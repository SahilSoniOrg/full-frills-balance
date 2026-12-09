import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import type AuditLog from '@/src/data/models/AuditLog';
import {
  prepareSettingsFromPayload,
  prepareSyncedAuditLog,
  prepareSyncedWorkplaceCreate,
  prepareSyncedWorkplaceUpdate,
} from '@/src/data/repositories/syncRecordWriters';
import {
  syncAggregateRowsFromLoaded,
  writeSyncEntityAggregate,
} from '@/src/data/repositories/syncEntityRegistry';
import { toProjectableSyncedSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import type { LoadedSyncRecords } from '@/src/data/repositories/syncEntityStore';
import type { SyncAuditEventPayload, SyncRecordKey } from '@/src/domain/sync/keys';
import { splitRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type { SyncWorkplacePayload, SyncWorkplaceSettingsPayload } from '@/src/domain/sync/records';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export interface SyncRecordApplyInput {
  recordKey: SyncRecordKey;
  deleted: boolean;
  payload: SyncRecordPayload | null;
}

export interface ApplySyncRecordsResult {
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
    const result = writeSyncEntityAggregate(entityType, {
      workplaceId: params.workplaceId,
      existing: syncAggregateRowsFromLoaded(entityType, entityId, params.loaded),
      payload: record.payload,
      deleted: record.deleted,
      createWorkplaceIfMissing: params.createWorkplaceIfMissing,
    });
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

export function prepareMissingAuditLogs(
  workplaceId: WorkplaceId,
  audits: readonly SyncAuditEventPayload[],
  existingAudits: ReadonlyMap<string, AuditLog>,
): Model[] {
  const operations: Model[] = [];
  const seen = new Set<string>();
  for (const audit of audits) {
    if (seen.has(audit.id)) continue;
    seen.add(audit.id);

    const existing = existingAudits.get(audit.id);
    if (!existing) {
      operations.push(prepareSyncedAuditLog(workplaceId, audit));
      continue;
    }

    // Null may mean unknown or deleted; only non-null server values fill gaps.
    const actingUserId = existing.actingUserId ?? audit.actingUserId ?? null;
    const originDeviceId = existing.originDeviceId ?? audit.originDeviceId ?? null;
    if (actingUserId !== existing.actingUserId || originDeviceId !== existing.originDeviceId) {
      operations.push(
        existing.prepareUpdate(row => {
          row.actingUserId = actingUserId;
          row.originDeviceId = originDeviceId;
        }),
      );
    }
  }
  return operations;
}
