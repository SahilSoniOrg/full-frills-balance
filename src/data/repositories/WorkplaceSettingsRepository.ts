import { formatSyncAggregateKey } from '@/src/domain/sync/writeBundle';
import { database } from '@/src/data/database/Database';
import type AuditLog from '@/src/data/models/AuditLog';
import WorkplaceSettings from '@/src/data/models/WorkplaceSettings';
import { auditRepository } from '@/src/data/repositories/AuditRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { validateWorkplaceId } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { storage } from '@/src/data/storage/storage';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import {
  WORKPLACE_PREFERENCES_KEY_PREFIX,
  type WorkplacePreferences,
} from '@/src/services/preferences/workplaceTypes';
import { serializeSyncAuditEvent } from '@/src/services/sync/journalSyncPayload';
import {
  extractWorkplaceSettingsAccountDependencies,
  serializeSyncWorkplaceSettings,
  hasSyncedWorkplacePreferenceValues,
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  SYNCED_WORKPLACE_PREFERENCE_KEYS,
  type SyncedWorkplaceSettings,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import { AuditAction } from '@/src/types/enums';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';

export type WorkplaceSettingsUpdater =
  | Partial<SyncedWorkplaceSettings>
  | ((current: SyncedWorkplaceSettings) => Partial<SyncedWorkplaceSettings> | null);

const settingsCollection = () => database.get<WorkplaceSettings>('workplace_settings');

export function parseWorkplaceSettingsRow(
  row: WorkplaceSettings | null | undefined,
  fallback?: Partial<WorkplacePreferences>,
): SyncedWorkplaceSettings {
  if (!row) return normalizeSyncedWorkplaceSettings(fallback ?? {});
  try {
    const parsed = JSON.parse(row.settingsJson) as Partial<WorkplacePreferences>;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return normalizeSyncedWorkplaceSettings({});
    }
    return normalizeSyncedWorkplaceSettings(parsed);
  } catch (error) {
    logger.warn('[WorkplaceSettingsRepository] Failed to parse settings_json row', {
      workplaceId: row.workplaceId,
      error,
    });
    return normalizeSyncedWorkplaceSettings({});
  }
}

export class WorkplaceSettingsRepository {
  async findRow(workplaceId: WorkplaceId): Promise<WorkplaceSettings | null> {
    validateWorkplaceId(workplaceId);
    const rows = await settingsCollection().query(Q.where('workplace_id', workplaceId)).fetch();
    return rows[0] ?? null;
  }

  async findRowsByWorkplaceIds(
    workplaceIds: readonly WorkplaceId[],
  ): Promise<Map<WorkplaceId, WorkplaceSettings>> {
    const uniqueIds = [...new Set(workplaceIds)];
    if (uniqueIds.length === 0) return new Map();
    for (const id of uniqueIds) validateWorkplaceId(id);
    const rows = await settingsCollection()
      .query(Q.where('workplace_id', Q.oneOf(uniqueIds)))
      .fetch();
    return new Map(rows.map(row => [row.workplaceId, row]));
  }

  async get(workplaceId: WorkplaceId): Promise<SyncedWorkplaceSettings> {
    const row = await this.findRow(workplaceId);
    return parseWorkplaceSettingsRow(row, preferences.workplace.getSnapshot(workplaceId));
  }

  prepareUpsertSync(
    workplaceId: WorkplaceId,
    existingRow: WorkplaceSettings | null | undefined,
    next: SyncedWorkplaceSettings,
  ): Model {
    validateWorkplaceId(workplaceId);
    const serialized = JSON.stringify(normalizeSyncedWorkplaceSettings(next));
    if (existingRow) {
      return existingRow.prepareUpdate(row => {
        row.settingsJson = serialized;
      });
    }
    return settingsCollection().prepareCreate(row => {
      row._raw.id = workplaceId;
      row.workplaceId = workplaceId;
      row.settingsJson = serialized;
    });
  }

  prepareCreateForRestore(workplaceId: WorkplaceId, value: Partial<WorkplacePreferences>): Model {
    return this.prepareUpsertSync(workplaceId, null, normalizeSyncedWorkplaceSettings(value));
  }

  prepareSettingsAuditLog(
    workplaceId: WorkplaceId,
    previous: SyncedWorkplaceSettings,
    next: SyncedWorkplaceSettings,
    isCreate: boolean,
  ): AuditLog {
    validateWorkplaceId(workplaceId);
    return auditRepository.prepareLog(
      {
        entityType: 'workplace_settings',
        entityId: workplaceId,
        action: isCreate ? AuditAction.CREATE : AuditAction.UPDATE,
        changes: isCreate ? { after: { ...next } } : settingsAuditBeforeAfter(previous, next),
      },
      workplaceId,
    );
  }

  async patch(
    workplaceId: WorkplaceId,
    updater: WorkplaceSettingsUpdater,
  ): Promise<SyncedWorkplaceSettings> {
    validateWorkplaceId(workplaceId);
    let committed: SyncedWorkplaceSettings | null = null;
    let fallbackResult: SyncedWorkplaceSettings | null = null;

    await database.write(async () => {
      const [existingRow, outboxContext] = await Promise.all([
        this.findRow(workplaceId),
        syncOutboxRepository.preloadEnqueueContext([workplaceId]),
      ]);
      const current = parseWorkplaceSettingsRow(
        existingRow,
        preferences.workplace.getSnapshot(workplaceId),
      );
      const patch = typeof updater === 'function' ? updater(current) : updater;
      if (!patch) {
        fallbackResult = current;
        return;
      }
      const next = normalizeSyncedWorkplaceSettings({
        ...current,
        ...sanitizeSyncedWorkplaceSettings(patch),
      });
      const serialized = JSON.stringify(next);
      if (existingRow && existingRow.settingsJson === serialized) {
        fallbackResult = next;
        return;
      }
      const upsertOp = this.prepareUpsertSync(workplaceId, existingRow, next);
      const auditLog = this.prepareSettingsAuditLog(workplaceId, current, next, !existingRow);
      const aggregate = formatSyncAggregateKey('workplace_settings', workplaceId);
      const outboxOps = syncOutboxRepository
        .prepareEnqueueBatchSync(
          [
            {
              workplaceId,
              primaryAggregateKey: aggregate,
              aggregateKeys: [aggregate],
              dependencies: extractWorkplaceSettingsAccountDependencies(next),
              bundle: {
                entities: { workplaceSettings: serializeSyncWorkplaceSettings(workplaceId, next) },
                tombstones: [],
              },
              beforeImages: existingRow
                ? {
                    entities: {
                      workplaceSettings: serializeSyncWorkplaceSettings(workplaceId, current),
                    },
                    created: {},
                  }
                : { entities: {}, created: { workplaceSettings: [workplaceId] } },
              auditEvents: [serializeSyncAuditEvent(auditLog)],
            },
          ],
          outboxContext,
        )
        .operations();
      await database.batch(upsertOp, auditLog, ...outboxOps);
      committed = next;
    });

    if (committed) {
      preferences.workplace.projectSyncedSettings(workplaceId, committed);
      return committed;
    }
    return fallbackResult ?? normalizeSyncedWorkplaceSettings({});
  }

  /**
   * Writes canonical workplace_settings without enqueuing an incremental outbox
   * action (used for restore, initial backfill, and pull convergence).
   */
  async replaceWithoutOutbox(
    workplaceId: WorkplaceId,
    value: Partial<WorkplacePreferences>,
  ): Promise<SyncedWorkplaceSettings> {
    validateWorkplaceId(workplaceId);
    const next = normalizeSyncedWorkplaceSettings(value);
    await database.write(async () => {
      const existingRow = await this.findRow(workplaceId);
      const op = this.prepareUpsertSync(workplaceId, existingRow, next);
      await database.batch(op);
    });
    preferences.workplace.projectSyncedSettings(workplaceId, next);
    return next;
  }

  /**
   * Hydrates WorkplacePreferencesStore from SQLite canonical rows and performs
   * a one-time idempotent backfill for any legacy MMKV-only workplaces.
   */
  async hydratePreferencesStore(): Promise<void> {
    const rows = await settingsCollection().query().fetch();
    const knownWorkplaces = new Set<string>();
    for (const row of rows) {
      knownWorkplaces.add(row.workplaceId);
      preferences.workplace.projectSyncedSettings(row.workplaceId, parseWorkplaceSettingsRow(row));
    }

    const backfillEntries: {
      workplaceId: WorkplaceId;
      settings: SyncedWorkplaceSettings;
    }[] = [];
    try {
      for (const key of storage.getAllKeys()) {
        if (!key.startsWith(WORKPLACE_PREFERENCES_KEY_PREFIX)) continue;
        const rawWorkplaceId = key.slice(WORKPLACE_PREFERENCES_KEY_PREFIX.length);
        if (!rawWorkplaceId || knownWorkplaces.has(rawWorkplaceId)) continue;
        const raw = storage.getString(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Partial<WorkplacePreferences>;
        if (
          typeof parsed !== 'object' ||
          parsed === null ||
          Array.isArray(parsed) ||
          !hasSyncedWorkplacePreferenceValues(parsed)
        ) {
          continue;
        }
        backfillEntries.push({
          workplaceId: asWorkplaceId(rawWorkplaceId),
          settings: normalizeSyncedWorkplaceSettings(parsed),
        });
      }
    } catch (error) {
      logger.warn('[WorkplaceSettingsRepository] Failed to scan MMKV for settings backfill', {
        error,
      });
    }

    if (backfillEntries.length === 0) return;

    await database.write(async () => {
      const existingByWorkplace = await this.findRowsByWorkplaceIds(
        backfillEntries.map(entry => entry.workplaceId),
      );
      const ops: Model[] = [];
      for (const entry of backfillEntries) {
        if (existingByWorkplace.has(entry.workplaceId)) continue;
        ops.push(this.prepareUpsertSync(entry.workplaceId, null, entry.settings));
      }
      if (ops.length > 0) {
        await database.batch(...ops);
      }
    });
    for (const entry of backfillEntries) {
      preferences.workplace.projectSyncedSettings(entry.workplaceId, entry.settings);
    }
  }
}

export const workplaceSettingsRepository = new WorkplaceSettingsRepository();

function settingsAuditBeforeAfter(
  previous: SyncedWorkplaceSettings,
  next: SyncedWorkplaceSettings,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const key of SYNCED_WORKPLACE_PREFERENCE_KEYS) {
    const previousValue = previous[key];
    const nextValue = next[key];
    if (JSON.stringify(previousValue) === JSON.stringify(nextValue)) continue;
    before[key] = previousValue ?? null;
    after[key] = nextValue ?? null;
  }
  return { before, after };
}
