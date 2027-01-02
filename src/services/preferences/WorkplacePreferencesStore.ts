import { AppConfig } from '@/src/constants/app-config';
import { WorkplaceId } from '@/src/types/ids';
import { logger } from '@/src/services/observability/logger';
import { BehaviorSubject, Observable } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { storage } from '@/src/data/storage/storage';
import { sanitizeSyncedWorkplaceSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import { GMAIL_BINDING_KEY_PREFIX, gmailBindingKey } from '@/src/services/email/gmailBindingKey';
import {
  DEFAULT_WORKPLACE_PREFERENCES,
  LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY,
  WORKPLACE_PREFERENCES_KEY_PREFIX,
  WorkplacePreferenceKey,
  WorkplacePreferences,
  workplacePreferencesStorageKey,
} from './workplaceTypes';

export class WorkplacePreferencesStore {
  private cache = new Map<string, WorkplacePreferences>();
  private cachedRaw = new Map<string, string>();
  private subjects = new Map<string, BehaviorSubject<WorkplacePreferences>>();

  getSnapshot(workplaceId: WorkplaceId): WorkplacePreferences {
    const cached = this.cache.get(workplaceId);
    if (cached) return cached;
    const loaded = this.load(workplaceId);
    this.cache.set(workplaceId, loaded);
    return loaded;
  }

  update(workplaceId: WorkplaceId, patch: Partial<WorkplacePreferences>): void {
    const next: WorkplacePreferences = {
      ...this.getSnapshot(workplaceId),
      ...this.sanitize(patch),
    };
    this.persist(workplaceId, next);
  }

  /**
   * Projects canonical SQLite-committed allowlisted settings into the synchronous
   * in-memory + MMKV read cache while preserving device-local keys.
   */
  projectSyncedSettings(
    workplaceId: WorkplaceId,
    settings: Pick<
      Partial<WorkplacePreferences>,
      | 'autoSettlePeopleBalances'
      | 'automaticTransactionCapture'
      | 'openCaptureMerchants'
      | 'captureDescriptionDefaults'
      | 'captureCategoryDefaults'
      | 'dismissedPatternIds'
      | 'accountMatcherSuppressions'
      | 'safeToSpendDays'
    >,
  ): void {
    this.update(workplaceId, settings);
  }

  replace(workplaceId: WorkplaceId, value: Partial<WorkplacePreferences>): void {
    // A restored Workplace must reconnect explicitly on this device.
    storage.remove(gmailBindingKey(workplaceId));
    this.persist(workplaceId, {
      ...DEFAULT_WORKPLACE_PREFERENCES,
      ...this.sanitize(value),
    });
    storage.remove(LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY);
  }

  observe<K extends WorkplacePreferenceKey>(
    workplaceId: WorkplaceId,
    key: K,
  ): Observable<WorkplacePreferences[K]> {
    return this.subject(workplaceId).pipe(
      map(prefs => prefs[key]),
      distinctUntilChanged(),
    );
  }

  clear(workplaceId?: WorkplaceId): void {
    if (workplaceId) {
      this.cache.delete(workplaceId);
      this.cachedRaw.delete(workplaceId);
      this.subjects.get(workplaceId)?.next({ ...DEFAULT_WORKPLACE_PREFERENCES });
      this.subjects.delete(workplaceId);
      try {
        storage.remove(workplacePreferencesStorageKey(workplaceId));
        storage.remove(gmailBindingKey(workplaceId));
      } catch (error) {
        logger.warn('Failed to clear workplace preferences from MMKV', { error });
      }
      return;
    }

    try {
      for (const key of storage.getAllKeys()) {
        if (
          key.startsWith(WORKPLACE_PREFERENCES_KEY_PREFIX) ||
          key.startsWith(GMAIL_BINDING_KEY_PREFIX)
        )
          storage.remove(key);
      }
    } catch (error) {
      logger.warn('Failed to clear all workplace preferences from MMKV', { error });
    }
    this.cache.clear();
    this.cachedRaw.clear();
    for (const subject of this.subjects.values()) {
      subject.next({ ...DEFAULT_WORKPLACE_PREFERENCES });
    }
    this.subjects.clear();
  }

  private subject(workplaceId: WorkplaceId): BehaviorSubject<WorkplacePreferences> {
    const existing = this.subjects.get(workplaceId);
    if (existing) return existing;
    const created = new BehaviorSubject(this.getSnapshot(workplaceId));
    this.subjects.set(workplaceId, created);
    return created;
  }

  private load(workplaceId: WorkplaceId): WorkplacePreferences {
    try {
      const stored = storage.getString(workplacePreferencesStorageKey(workplaceId));
      if (!stored) return { ...DEFAULT_WORKPLACE_PREFERENCES };
      const parsed = JSON.parse(stored) as Partial<WorkplacePreferences>;
      if (typeof parsed !== 'object' || parsed === null) {
        return { ...DEFAULT_WORKPLACE_PREFERENCES };
      }
      this.cachedRaw.set(workplaceId, stored);
      return { ...DEFAULT_WORKPLACE_PREFERENCES, ...this.sanitize(parsed) };
    } catch (error) {
      logger.error('Failed to reload workplace preferences from MMKV', { error });
      return { ...DEFAULT_WORKPLACE_PREFERENCES };
    }
  }

  private persist(workplaceId: WorkplaceId, next: WorkplacePreferences): void {
    const key = workplacePreferencesStorageKey(workplaceId);
    const serialized = JSON.stringify(next);
    let stored: string | undefined;
    try {
      stored = storage.getString(key);
    } catch {
      stored = undefined;
    }

    if (stored === serialized) {
      if (this.cache.has(workplaceId) && this.cachedRaw.get(workplaceId) === serialized) {
        return;
      }
      this.cache.set(workplaceId, next);
      this.cachedRaw.set(workplaceId, serialized);
      const subject = this.subjects.get(workplaceId);
      if (subject) subject.next(next);
      else this.subjects.set(workplaceId, new BehaviorSubject(next));
      return;
    }

    try {
      storage.set(key, serialized);
    } catch (error) {
      logger.error('Failed to save workplace preferences to MMKV', { error });
      throw error;
    }
    this.cache.set(workplaceId, next);
    this.cachedRaw.set(workplaceId, serialized);
    const subject = this.subjects.get(workplaceId);
    if (subject) subject.next(next);
    else this.subjects.set(workplaceId, new BehaviorSubject(next));
  }

  private sanitize(input: Partial<WorkplacePreferences>): Partial<WorkplacePreferences> {
    const sanitized = { ...input };
    if ('historicalSmsCaptureBackfillVersion' in sanitized) {
      sanitized.historicalSmsCaptureBackfillVersion =
        sanitized.historicalSmsCaptureBackfillVersion === 1 ? 1 : undefined;
    }
    if ('historicalSmsMerchantRepairVersion' in sanitized) {
      const version = sanitized.historicalSmsMerchantRepairVersion;
      sanitized.historicalSmsMerchantRepairVersion =
        typeof version === 'number' &&
        Number.isSafeInteger(version) &&
        version > 0 &&
        version <= AppConfig.migrations.historicalSmsMerchantRepair
          ? version
          : undefined;
    }
    delete (sanitized as { isSmsImportEnabled?: boolean }).isSmsImportEnabled;
    if ('accountMatcherRefreshPending' in sanitized) {
      sanitized.accountMatcherRefreshPending = sanitized.accountMatcherRefreshPending === true;
    }
    return { ...sanitized, ...sanitizeSyncedWorkplaceSettings(input) };
  }
}
