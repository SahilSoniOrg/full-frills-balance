import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import {
  syncAggregateRowsFromLoaded,
  syncEntityRegistry,
} from '@/src/data/repositories/syncEntities';
import type { LoadedSyncRecords } from '@/src/data/repositories/syncEntityStore';
import {
  prepareSettingsFromPayload,
  prepareSyncedWorkplaceCreate,
  prepareSyncedWorkplaceUpdate,
} from '@/src/data/repositories/syncRecordWriters';
import { toProjectableSyncedSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import { splitRecordKey, type SyncRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncWorkplacePayload, SyncWorkplaceSettingsPayload } from '@/src/domain/sync/records';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export interface SyncRecordApplyInput {
  recordKey: SyncRecordKey;
  deleted: boolean;
  payload: SyncRecordPayload | null;
  actingUserId?: string | null;
  originDeviceId?: string | null;
}

interface ApplySyncRecordsResult {
  ops: Model[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuilds: BalanceRebuildRequest[];
}

export function applySyncRecords(params: {
  workplaceId: WorkplaceId;
  records: readonly SyncRecordApplyInput[];
  loaded: LoadedSyncRecords;
  createWorkplaceIfMissing?: boolean;
}): ApplySyncRecordsResult {
  const ops: Model[] = [];
  const rebuilds = new Map<string, number>();
  let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
  const seen = new Set<string>();

  let workplaceRecord: SyncRecordApplyInput | undefined;
  let settingsRecord: SyncRecordApplyInput | undefined;
  for (const record of params.records) {
    const { entityType } = splitRecordKey(record.recordKey);
    if (entityType === 'workplace' && !workplaceRecord) workplaceRecord = record;
    else if (entityType === 'workplace_settings' && !settingsRecord) settingsRecord = record;
  }
  const serializedSettings: string | null | undefined = settingsRecord
    ? settingsRecord.deleted
      ? null
      : (() => {
          const payload = settingsRecord.payload as SyncWorkplaceSettingsPayload;
          updatedSettings = payload;
          return JSON.stringify(toProjectableSyncedSettings(payload));
        })()
    : undefined;
  if (workplaceRecord && !workplaceRecord.deleted) {
    const payload = workplaceRecord.payload as SyncWorkplacePayload;
    const existing = params.loaded.workplace;
    if (existing) {
      ops.push(
        prepareSyncedWorkplaceUpdate(
          existing,
          payload.name,
          payload.icon,
          payload.defaultCurrencyCode,
          payload.updatedAt,
          serializedSettings,
        ),
      );
    } else if (params.createWorkplaceIfMissing) {
      ops.push(
        prepareSyncedWorkplaceCreate(
          payload.id,
          payload.name,
          payload.icon,
          payload.defaultCurrencyCode,
          payload.createdAt,
          payload.updatedAt,
          serializedSettings,
        ),
      );
    }
  } else if (settingsRecord && params.loaded.workplace) {
    if (settingsRecord.deleted) {
      ops.push(
        params.loaded.workplace.prepareUpdate(row => {
          row.settingsJson = undefined;
        }),
      );
    } else {
      ops.push(
        prepareSettingsFromPayload(
          params.loaded.workplace,
          settingsRecord.payload as SyncWorkplaceSettingsPayload,
        ),
      );
    }
  }

  for (const record of params.records) {
    if (seen.has(record.recordKey)) continue;
    seen.add(record.recordKey);
    const { entityType, entityId } = splitRecordKey(record.recordKey);
    if (entityType === 'workplace' || entityType === 'workplace_settings') continue;
    const writer = syncEntityRegistry[entityType].writeAggregate;
    const result = writer
      ? writer({
          workplaceId: params.workplaceId,
          existing: syncAggregateRowsFromLoaded(entityType, entityId, params.loaded),
          payload: record.payload,
          deleted: record.deleted,
          actingUserId: record.actingUserId,
          originDeviceId: record.originDeviceId,
        })
      : { ops: [], rebuilds: [] };
    ops.push(...result.ops);
    for (const rebuild of result.rebuilds) {
      const current = rebuilds.get(rebuild.accountId);
      rebuilds.set(
        rebuild.accountId,
        current === undefined ? rebuild.fromDate : Math.min(current, rebuild.fromDate),
      );
    }
  }

  return {
    ops,
    updatedSettings,
    rebuilds: [...rebuilds].map(([accountId, fromDate]) => ({
      workplaceId: params.workplaceId,
      accountId: accountId as AccountId,
      fromDate,
    })),
  };
}
