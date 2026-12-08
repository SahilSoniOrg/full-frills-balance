import { database } from '@/src/data/database/Database';
import Workplace from '@/src/data/models/Workplace';
import {
  runAccountingWriteSession,
  stageWorkplaceSettingsPatch,
} from '@/src/data/repositories/AccountingWriteSession';
import { storage } from '@/src/data/storage/storage';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import {
  LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY,
  WORKPLACE_PREFERENCES_KEY_PREFIX,
  type WorkplacePreferences,
} from '@/src/services/preferences/workplaceTypes';
import {
  hasSyncedWorkplacePreferenceValues,
  normalizeSyncedWorkplaceSettings,
  sanitizeSyncedWorkplaceSettings,
  type SyncedWorkplaceSettings,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/syncedWorkplaceSettings';
import {
  findWorkplaceSettingsRow,
  findWorkplaceSettingsRows,
  parseWorkplaceSettingsRow,
  prepareWorkplaceSettingsUpdate,
  settingsSnapshot,
} from '@/src/data/repositories/workplaceSettingsRow';
import { validateWorkplaceId } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export type { SyncedWorkplaceSettings, WorkplaceSettingsUpdater };
export { parseWorkplaceSettingsRow };

const workplacesCollection = () => database.get<Workplace>('workplaces');

export class WorkplaceSettingsRepository {
  async get(workplaceId: WorkplaceId): Promise<SyncedWorkplaceSettings> {
    const row = await findWorkplaceSettingsRow(workplaceId);
    return parseWorkplaceSettingsRow(row, settingsSnapshot(workplaceId));
  }

  async patch(
    workplaceId: WorkplaceId,
    updater: WorkplaceSettingsUpdater,
  ): Promise<SyncedWorkplaceSettings> {
    validateWorkplaceId(workplaceId);
    let result: SyncedWorkplaceSettings | null = null;
    await runAccountingWriteSession(async session => {
      stageWorkplaceSettingsPatch(session, workplaceId, current => {
        const patch = typeof updater === 'function' ? updater(current) : updater;
        if (!patch) {
          result = current;
          return null;
        }
        const next = normalizeSyncedWorkplaceSettings({
          ...current,
          ...sanitizeSyncedWorkplaceSettings(patch),
        });
        result = next;
        return JSON.stringify(current) === JSON.stringify(next) ? null : patch;
      });
    });
    return result ?? normalizeSyncedWorkplaceSettings({});
  }

  /**
   * Hydrates WorkplacePreferencesStore from SQLite canonical rows and performs
   * a one-time idempotent backfill for any legacy MMKV-only workplaces.
   */
  async hydratePreferencesStore(): Promise<void> {
    const rows = await workplacesCollection().query().fetch();
    const knownWorkplaces = new Set<string>();
    for (const row of rows) {
      if (!row.settingsJson) continue;
      knownWorkplaces.add(row.id);
      preferences.workplace.projectSyncedSettings(row.id, parseWorkplaceSettingsRow(row));
    }

    if (storage.getString(LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY) === 'complete') return;

    const backfillEntries: { workplaceId: WorkplaceId; settings: SyncedWorkplaceSettings }[] = [];
    let scanSucceeded = false;
    try {
      for (const key of storage.getAllKeys()) {
        if (!key.startsWith(WORKPLACE_PREFERENCES_KEY_PREFIX)) continue;
        const rawWorkplaceId = key.slice(WORKPLACE_PREFERENCES_KEY_PREFIX.length);
        if (!rawWorkplaceId || knownWorkplaces.has(rawWorkplaceId)) continue;
        const raw = storage.getString(key);
        if (!raw) continue;
        let parsed: Partial<WorkplacePreferences>;
        try {
          parsed = JSON.parse(raw) as Partial<WorkplacePreferences>;
        } catch {
          continue;
        }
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
      scanSucceeded = true;
    } catch (error) {
      logger.warn('[WorkplaceSettingsRepository] Failed to scan MMKV for settings backfill', {
        error,
      });
    }

    if (backfillEntries.length > 0) {
      await database.write(async () => {
        const existingByWorkplace = await findWorkplaceSettingsRows(
          backfillEntries.map(entry => entry.workplaceId),
        );
        const ops: Model[] = [];
        for (const entry of backfillEntries) {
          const workplace = existingByWorkplace.get(entry.workplaceId);
          if (!workplace || workplace.settingsJson) continue;
          ops.push(prepareWorkplaceSettingsUpdate(workplace, entry.settings));
        }
        if (ops.length > 0) await database.batch(...ops);
      });
      for (const entry of backfillEntries) {
        preferences.workplace.projectSyncedSettings(entry.workplaceId, entry.settings);
      }
    }

    if (scanSucceeded) storage.set(LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY, 'complete');
  }
}

export const workplaceSettingsRepository = new WorkplaceSettingsRepository();
