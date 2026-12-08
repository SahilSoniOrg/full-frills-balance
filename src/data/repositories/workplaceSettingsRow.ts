import { database } from '@/src/data/database/Database';
import type AuditLog from '@/src/data/models/AuditLog';
import Workplace from '@/src/data/models/Workplace';
import { auditRepository } from '@/src/data/repositories/AuditRepository';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import type { WorkplacePreferences } from '@/src/services/preferences/workplaceTypes';
import { AuditAction } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';
import {
  capturePreparedModelSnapshot,
  queueModelUpdate,
} from '@/src/data/repositories/modelUpdateQueue';
import {
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  SYNCED_WORKPLACE_PREFERENCE_KEYS,
  type SyncedWorkplaceSettings,
  type WorkplaceSettingsUpdater,
} from './syncedWorkplaceSettings';

const workplacesCollection = () => database.get<Workplace>('workplaces');

export function validateWorkplaceId(id: WorkplaceId): void {
  if (!id.trim()) throw new Error('Invalid workplace ID');
}

export function parseWorkplaceSettingsRow(
  row: Workplace | null | undefined,
  fallback?: Partial<WorkplacePreferences>,
): SyncedWorkplaceSettings {
  if (!row?.settingsJson) return normalizeSyncedWorkplaceSettings(fallback ?? {});
  try {
    const parsed = JSON.parse(row.settingsJson) as Partial<WorkplacePreferences>;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return normalizeSyncedWorkplaceSettings({});
    }
    return normalizeSyncedWorkplaceSettings(parsed);
  } catch (error) {
    logger.warn('[WorkplaceSettingsRepository] Failed to parse settings_json row', {
      workplaceId: row.id,
      error,
    });
    return normalizeSyncedWorkplaceSettings({});
  }
}

export async function findWorkplaceSettingsRow(
  workplaceId: WorkplaceId,
): Promise<Workplace | null> {
  validateWorkplaceId(workplaceId);
  const rows = await workplacesCollection().query(Q.where('id', workplaceId)).fetch();
  return rows[0] ?? null;
}

export async function findWorkplaceSettingsRows(
  workplaceIds: readonly WorkplaceId[],
): Promise<Map<WorkplaceId, Workplace>> {
  const uniqueIds = [...new Set(workplaceIds)];
  if (uniqueIds.length === 0) return new Map();
  for (const id of uniqueIds) validateWorkplaceId(id);
  const rows = await workplacesCollection()
    .query(Q.where('id', Q.oneOf(uniqueIds)))
    .fetch();
  return new Map(rows.map(row => [row.id, row]));
}

export function prepareWorkplaceSettingsUpdate(
  existingRow: Workplace,
  next: SyncedWorkplaceSettings,
): Model {
  const serialized = JSON.stringify(normalizeSyncedWorkplaceSettings(next));
  return queueModelUpdate(existingRow, row => {
    row.settingsJson = serialized;
  });
}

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

export function prepareWorkplaceSettingsAudit(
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

export function settingsSnapshot(workplaceId: WorkplaceId): Partial<WorkplacePreferences> {
  return preferences.workplace.getSnapshot(workplaceId);
}

export function prepareSettingsWrites(
  patches: ReadonlyMap<WorkplaceId, readonly WorkplaceSettingsUpdater[]>,
  existing: ReadonlyMap<WorkplaceId, Workplace>,
  existingOperations: readonly Model[] = [],
) {
  const operations: Model[] = [];
  const projectedSettings: { workplaceId: WorkplaceId; settings: SyncedWorkplaceSettings }[] = [];
  const preparedWorkplaces = new Map<WorkplaceId, Workplace>();
  for (const op of existingOperations) {
    if (op instanceof Workplace) preparedWorkplaces.set(op.id, op);
  }
  for (const [workplaceId, updaters] of patches) {
    const preparedWorkplace = preparedWorkplaces.get(workplaceId);
    const row = preparedWorkplace ?? existing.get(workplaceId);
    if (!row) continue;
    const hadSettings = Boolean(row.settingsJson);
    const before = parseWorkplaceSettingsRow(row, settingsSnapshot(workplaceId));
    let settings = before;
    for (const updater of updaters) {
      const patch = typeof updater === 'function' ? updater(settings) : updater;
      if (patch) {
        settings = normalizeSyncedWorkplaceSettings({
          ...settings,
          ...sanitizeSyncedWorkplaceSettings(patch),
        });
      }
    }
    if (JSON.stringify(before) === JSON.stringify(settings)) continue;
    if (preparedWorkplace) {
      // Already prepared/deferred in this batch; snapshot once so pre-commit
      // recovery can undo this in-place settings_json write with the rest.
      capturePreparedModelSnapshot(preparedWorkplace);
      (preparedWorkplace._raw as Record<string, unknown>).settings_json = JSON.stringify(settings);
    } else {
      operations.push(prepareWorkplaceSettingsUpdate(row, settings));
    }
    operations.push(prepareWorkplaceSettingsAudit(workplaceId, before, settings, !hadSettings));
    projectedSettings.push({ workplaceId, settings });
  }
  return { operations, projectedSettings };
}
