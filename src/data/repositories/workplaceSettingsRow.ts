import { database } from '@/src/data/database/Database';
import type AuditLog from '@/src/data/models/AuditLog';
import Workplace from '@/src/data/models/Workplace';
import { auditRepository } from '@/src/data/repositories/AuditRepository';
import { validateWorkplaceId } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import type { WorkplacePreferences } from '@/src/services/preferences/workplaceTypes';
import { AuditAction } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';
import { Q, type Model } from '@nozbe/watermelondb';
import { queueModelUpdate } from '@/src/data/repositories/modelUpdateQueue';
import {
  normalizeSyncedWorkplaceSettings,
  SYNCED_WORKPLACE_PREFERENCE_KEYS,
  type SyncedWorkplaceSettings,
} from './syncedWorkplaceSettings';

const workplacesCollection = () => database.get<Workplace>('workplaces');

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
