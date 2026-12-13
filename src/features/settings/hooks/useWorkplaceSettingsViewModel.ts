import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCurrencies } from '@/src/hooks/use-currencies';
import { useStsPreferences } from '@/src/hooks/useStsPreferences';
import { analytics } from '@/src/services/analytics';
import { workplaceService } from '@/src/services/WorkplaceService';
import { AppConfig } from '@/src/constants/app-config';
import type { IconName } from '@/src/types/domainIcons';
import type { PlainCurrency, PlainWorkplace } from '@/src/types/plainDtos';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import { notifySettingsPatchFailure } from '@/src/utils/notifySettingsPatchFailure';
import { useCallback, useState, useSyncExternalStore } from 'react';

export interface WorkplaceSettingsViewModel {
  activeWorkplace: PlainWorkplace;
  workplaceCurrency: string;
  currencies: PlainCurrency[];
  onUpdateCurrency: (code: string) => Promise<void>;
  safeToSpendDays: number;
  setSafeToSpendDays: (days: number) => void;
  autoSettlePeopleBalances: boolean;
  setAutoSettlePeopleBalances: (enabled: boolean) => void;
  updateWorkplaceDetails: (name: string, icon: IconName) => Promise<boolean>;
  deleteWorkplace: () => void;
  deletingWorkplaceId: string | null;
}

export function useWorkplaceSettingsViewModel(): WorkplaceSettingsViewModel {
  const {
    workplaceId: activeWorkplaceId,
    defaultCurrencyCode: workplaceCurrency,
    deleteWorkplace: deleteActiveWorkplace,
    activeWorkplace,
  } = useWorkplace();
  const { currencies } = useCurrencies();
  const { safeToSpendDays, setSafeToSpendDays: setStsSafeToSpendDays } = useStsPreferences();
  const autoSettlePeopleBalances = useSyncExternalStore(
    onChange => {
      const subscription = preferences.workplace
        .observe(activeWorkplaceId, 'autoSettlePeopleBalances')
        .subscribe(onChange);
      return () => subscription.unsubscribe();
    },
    () => preferences.workplace.getSnapshot(activeWorkplaceId).autoSettlePeopleBalances ?? false,
  );
  const [deletingWorkplaceId, setDeletingWorkplaceId] = useState<string | null>(null);

  const onUpdateCurrency = useCallback(
    async (code: string) => {
      await workplaceService.updateWorkplace(activeWorkplaceId, { defaultCurrencyCode: code });
      analytics.trackFeatureUsage('settings', 'change_currency', { currency_code: code });
    },
    [activeWorkplaceId],
  );

  const setSafeToSpendDays = useCallback(
    (value: number) => {
      setStsSafeToSpendDays(value);
      analytics.trackFeatureUsage('settings', 'change_safe_to_spend_days', { days: value });
    },
    [setStsSafeToSpendDays],
  );
  const setAutoSettlePeopleBalances = useCallback(
    (enabled: boolean) => {
      void workplaceService
        .patchSettings(activeWorkplaceId, {
          autoSettlePeopleBalances: enabled,
        })
        .catch(() => {
          notifySettingsPatchFailure(
            AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase(),
          );
        });
    },
    [activeWorkplaceId],
  );

  const updateWorkplaceDetails = useCallback(
    async (name: string, icon: IconName) => {
      try {
        await workplaceService.updateWorkplace(activeWorkplaceId, { name, icon });
        analytics.trackFeatureUsage('settings', 'update_workplace_icon', { icon });
        return true;
      } catch {
        toast.error(
          `Failed to update ${AppConfig.strings.audit.entityLabels.workplace.toLowerCase()}.`,
        );
        return false;
      }
    },
    [activeWorkplaceId],
  );

  const deleteWorkplace = useCallback(async () => {
    let isLast = false;
    const spaceEntity = AppConfig.strings.audit.entityLabels.workplace;
    const spaceLower = spaceEntity.toLowerCase();
    try {
      const workplaces = await workplaceService.getAllWorkplaces();
      if (!workplaces.some(workplace => workplace.id === activeWorkplace.id)) {
        toast.error(`This ${spaceLower} could not be found. Please try again.`);
        return;
      }
      isLast = workplaces.length === 1;
    } catch {
      toast.error(`${AppConfig.strings.settings.workplacePicker.loadError}. Please try again.`);
      return;
    }
    confirm.show({
      title: AppConfig.strings.settings.workplaceManagement.deleteTitle,
      message: AppConfig.strings.settings.workplaceManagement.deleteMessage(
        activeWorkplace.name,
        isLast,
      ),
      confirmText: AppConfig.strings.settings.workplaceManagement.deleteConfirm,
      destructive: true,
      requiredConfirmationValue: activeWorkplace.name,
      onConfirm: async () => {
        setDeletingWorkplaceId(activeWorkplace.id);
        try {
          const result = await deleteActiveWorkplace(activeWorkplace.id);
          if (result.status === 'committed_with_warnings') {
            toast.warning(`${spaceEntity} deleted, but some follow-up steps had problems.`, {
              retainOnRemount: isLast,
            });
          } else {
            toast.success(`${spaceEntity} deleted.`, { retainOnRemount: isLast });
          }
        } catch {
          toast.error(
            `Could not confirm whether the ${spaceLower} was deleted. Check your spaces.`,
            { retainOnRemount: isLast },
          );
        } finally {
          setDeletingWorkplaceId(null);
        }
      },
    });
  }, [activeWorkplace, deleteActiveWorkplace]);

  return {
    activeWorkplace,
    workplaceCurrency,
    currencies,
    onUpdateCurrency,
    safeToSpendDays,
    setSafeToSpendDays,
    autoSettlePeopleBalances,
    setAutoSettlePeopleBalances,
    updateWorkplaceDetails,
    deleteWorkplace,
    deletingWorkplaceId,
  };
}
