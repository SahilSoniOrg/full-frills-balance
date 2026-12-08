import { AppConfig } from '@/src/constants/app-config';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import { notifySettingsPatchFailure } from '@/src/utils/notifySettingsPatchFailure';
import { useCallback, useSyncExternalStore } from 'react';

type StsPreferencesState = {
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
    void workplaceService.patchSettings(workplaceId, { safeToSpendDays: days }).catch(() => {
      notifySettingsPatchFailure(
        AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase(),
      );
    });
  }, []);

  return {
    safeToSpendDays,
    setSafeToSpendDays,
  };
}
