import { AppConfig } from '@/src/constants/app-config';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import { useCallback, useSyncExternalStore } from 'react';

export type StsPreferencesState = {
  safeToSpendDays: number;
  setSafeToSpendDays: (days: number) => void;
};

/**
 * Scoped safe-to-spend horizon prefs — expandable without growing UIContext.
 */
export function useStsPreferences(): StsPreferencesState {
  const safeToSpendDays = useSyncExternalStore(
    onStoreChange => {
      const sub = preferences.sts.observeSafeToSpendDays().subscribe(() => {
        onStoreChange();
      });
      return () => sub.unsubscribe();
    },
    () => preferences.sts.safeToSpendDays || AppConfig.defaults.safeToSpendDays,
    () => preferences.sts.safeToSpendDays || AppConfig.defaults.safeToSpendDays,
  );

  const setSafeToSpendDays = useCallback((days: number) => {
    const workplaceId = preferences.device.activeWorkplaceId;
    if (!workplaceId) return;
    void workplaceSettingsRepository.patch(workplaceId, { safeToSpendDays: days }).catch(() => {
      toast.error(
        `Failed to update ${AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase()}.`,
      );
    });
  }, []);

  return {
    safeToSpendDays,
    setSafeToSpendDays,
  };
}
