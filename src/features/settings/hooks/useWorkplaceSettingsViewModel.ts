import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCurrencies } from '@/src/hooks/use-currencies';
import { useStsPreferences } from '@/src/hooks/useStsPreferences';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import {
  workplaceConflictResolutionService,
  workplaceSyncWorker,
  type SyncMode,
  type SyncPausedReason,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { patchWorkplaceSettings } from '@/src/services/workplace/workplaceSettingsCommands';
import type { IconName } from '@/src/types/domainIcons';
import type { PlainCurrency, PlainWorkplace } from '@/src/types/plainDtos';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

export interface WorkplaceSettingsViewModel {
  activeWorkplace: PlainWorkplace;
  workplaceCurrency: string;
  currencies: PlainCurrency[];
  onUpdateCurrency: (code: string) => Promise<void>;
  safeToSpendDays: number;
  setSafeToSpendDays: (days: number) => void;
  autoSettlePeopleBalances: boolean;
  setAutoSettlePeopleBalances: (enabled: boolean) => void;
  isWorkplaceSynced: boolean;
  syncMode: SyncMode;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  isSyncing: boolean;
  onChangeSyncMode: (mode: SyncMode) => Promise<void>;
  onRetrySync: () => Promise<void>;
  openConflictCount: number;
  onReviewSyncConflicts: () => void;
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
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [syncMode, setSyncMode] = useState<SyncMode>('off');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [syncPausedReason, setSyncPausedReason] = useState<SyncPausedReason>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [openConflictCount, setOpenConflictCount] = useState(0);
  const [deletingWorkplaceId, setDeletingWorkplaceId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setIsWorkplaceSynced(false);
    setSyncMode('off');
    setLastSyncedAt(null);
    setLastSyncError(null);
    setSyncPausedReason(null);
    setOpenConflictCount(0);

    const syncedSub = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(activeWorkplaceId)
      .subscribe({
        next: synced => {
          if (active) setIsWorkplaceSynced(synced);
        },
        error: () => {
          if (active) setIsWorkplaceSynced(false);
        },
      });

    const stateSub = workplaceSyncWorker.observeWorkplaceSyncState(activeWorkplaceId).subscribe({
      next: state => {
        if (!active) return;
        if (!state || !state.cloudWorkplaceId) {
          setSyncMode('off');
          setLastSyncedAt(null);
          setLastSyncError(null);
          setSyncPausedReason(null);
          return;
        }
        setIsWorkplaceSynced(true);
        setSyncMode(state.syncMode);
        setLastSyncedAt(state.lastSyncedAt);
        setLastSyncError(state.lastSyncError);
        setSyncPausedReason(state.syncPausedReason);
      },
      error: () => {
        if (!active) return;
        setSyncMode('off');
        setLastSyncedAt(null);
        setLastSyncError(null);
        setSyncPausedReason(null);
      },
    });

    const countSub = workplaceConflictResolutionService
      .observeOpenConflictCount(activeWorkplaceId)
      .subscribe({
        next: count => {
          if (active) setOpenConflictCount(count);
        },
        error: () => {
          if (active) setOpenConflictCount(0);
        },
      });

    return () => {
      active = false;
      syncedSub.unsubscribe();
      stateSub.unsubscribe();
      countSub.unsubscribe();
    };
  }, [activeWorkplaceId]);

  const onChangeSyncMode = useCallback(
    async (mode: SyncMode) => {
      setIsSyncing(true);
      try {
        const result = await workplaceSyncWorker.setSyncMode(activeWorkplaceId, mode);
        if (mode === 'off') {
          toast.info(CLOUD_ACCOUNT_STRINGS.syncPausedNotice);
        } else if (
          result.pausedForUnsupportedContract ||
          result.skippedReason === 'update_required'
        ) {
          toast.warning(CLOUD_ACCOUNT_STRINGS.updateRequiredToSync);
        } else {
          toast.success(CLOUD_ACCOUNT_STRINGS.syncResumedNotice);
        }
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
      } finally {
        setIsSyncing(false);
      }
    },
    [activeWorkplaceId],
  );

  const onRetrySync = useCallback(async () => {
    setIsSyncing(true);
    try {
      const result = await workplaceSyncWorker.syncNow(activeWorkplaceId);
      if (result.pausedForUnsupportedContract || result.skippedReason === 'update_required') {
        toast.warning(CLOUD_ACCOUNT_STRINGS.updateRequiredToSync);
      } else if (result.skippedReason === 'sync_off') {
        toast.info(CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel);
      } else if (result.skippedReason === 'auth_required') {
        toast.warning(CLOUD_ACCOUNT_STRINGS.authRequiredToSync);
      } else {
        toast.success(CLOUD_ACCOUNT_STRINGS.syncSuccess);
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
    } finally {
      setIsSyncing(false);
    }
  }, [activeWorkplaceId]);

  const onReviewSyncConflicts = useCallback(() => {
    AppNavigation.toSyncConflicts();
  }, []);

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
      void patchWorkplaceSettings(activeWorkplaceId, {
        autoSettlePeopleBalances: enabled,
      }).catch(() => {
        toast.error(
          `Failed to update ${AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase()}.`,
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
            toast.warning(`${spaceEntity} deleted, but some follow-up steps had problems.`);
          } else {
            toast.success(`${spaceEntity} deleted.`);
          }
        } catch {
          toast.error(
            `Could not confirm whether the ${spaceLower} was deleted. Check your spaces.`,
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
    isWorkplaceSynced,
    syncMode,
    lastSyncedAt,
    lastSyncError,
    syncPausedReason,
    isSyncing,
    onChangeSyncMode,
    onRetrySync,
    openConflictCount,
    onReviewSyncConflicts,
    updateWorkplaceDetails,
    deleteWorkplace,
    deletingWorkplaceId,
  };
}
