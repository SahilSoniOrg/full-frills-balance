import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { showCloudDeletionConfirm } from '@/src/features/settings/components/syncSafetyConfirms';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { useCurrencies } from '@/src/hooks/use-currencies';
import { useStsPreferences } from '@/src/hooks/useStsPreferences';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import {
  observeWorkplaceSyncState,
  workplaceCloudDeletionService,
  workplaceConflictResolutionService,
  workplaceSyncWorker,
  type SyncMode,
  type SyncPausedReason,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { notifySettingsPatchFailure } from '@/src/utils/notifySettingsPatchFailure';
import type { IconName } from '@/src/types/domainIcons';
import type { PlainCurrency, PlainWorkplace } from '@/src/types/plainDtos';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { catchError, combineLatest, of } from 'rxjs';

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
  cloudDeletionExpiresAt: number | null;
  openConflictCount: number;
  isSyncing: boolean;
  isRestoringCloud: boolean;
  isKeepingLocalOnly: boolean;
  onChangeSyncMode: (mode: SyncMode) => Promise<void>;
  onRetrySync: () => Promise<void>;
  onRestoreCloudWorkplace: () => Promise<void>;
  onExportBackupForGenerationPause: () => void;
  onKeepLocalOnlyAfterGenerationPause: () => Promise<void>;
  onReviewSyncConflicts: () => void;
  updateWorkplaceDetails: (name: string, icon: IconName) => Promise<boolean>;
  deleteWorkplace: () => void;
  removeFromThisDevice: () => void;
  requestCloudDeletionReview: () => Promise<void>;
  deletingWorkplaceId: string | null;
}

interface WorkplaceSyncFields {
  isWorkplaceSynced: boolean;
  syncMode: SyncMode;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  openConflictCount: number;
}

const EMPTY_SYNC: WorkplaceSyncFields = {
  isWorkplaceSynced: false,
  syncMode: 'off',
  lastSyncedAt: null,
  lastSyncError: null,
  syncPausedReason: null,
  cloudDeletionExpiresAt: null,
  openConflictCount: 0,
};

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
  const [sync, setSync] = useState(EMPTY_SYNC);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRestoringCloud, setIsRestoringCloud] = useState(false);
  const [isKeepingLocalOnly, setIsKeepingLocalOnly] = useState(false);

  useEffect(() => {
    let active = true;
    const workplaceId = activeWorkplace.id;
    const sub = combineLatest([
      observeWorkplaceSyncState(workplaceId).pipe(catchError(() => of(null))),
      workplaceConflictResolutionService
        .observeOpenConflictCount(workplaceId)
        .pipe(catchError(() => of(0))),
      workplaceConflictResolutionService
        .observeFailedValidationActions(workplaceId)
        .pipe(catchError(() => of([]))),
    ]).subscribe(([state, conflictCount, failedActions]) => {
      const openConflictCount = conflictCount + failedActions.length;
      if (!active) return;
      if (!state) {
        setSync({ ...EMPTY_SYNC, openConflictCount });
        return;
      }
      setSync({
        isWorkplaceSynced: Boolean(state.cloudWorkplaceId),
        syncMode: state.cloudWorkplaceId ? state.syncMode : 'off',
        lastSyncedAt: state.lastSyncedAt,
        lastSyncError: state.lastSyncError,
        syncPausedReason: state.syncPausedReason,
        cloudDeletionExpiresAt: state.cloudDeletionExpiresAt,
        openConflictCount,
      });
    });

    return () => {
      active = false;
      sub.unsubscribe();
    };
  }, [activeWorkplace.id]);

  const runSyncAction = useCallback(
    async (setBusy: (busy: boolean) => void, task: () => Promise<void>) => {
      setBusy(true);
      try {
        await task();
      } catch (cause) {
        toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const onChangeSyncMode = useCallback(
    (mode: SyncMode) =>
      runSyncAction(setIsSyncing, async () => {
        const result = await workplaceSyncWorker.setSyncMode(activeWorkplace.id, mode);
        if (mode === 'off') {
          toast.info(CLOUD_ACCOUNT_STRINGS.syncPausedNotice);
        } else {
          const notice = syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncResumedNotice);
          toast[notice.severity](notice.message);
        }
      }),
    [activeWorkplace.id, runSyncAction],
  );

  const onRetrySync = useCallback(
    () =>
      runSyncAction(setIsSyncing, async () => {
        const result = await workplaceSyncWorker.syncNow(activeWorkplace.id);
        const notice = syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncSuccess);
        toast[notice.severity](notice.message);
      }),
    [activeWorkplace.id, runSyncAction],
  );

  const onRestoreCloudWorkplace = useCallback(
    () =>
      runSyncAction(setIsRestoringCloud, async () => {
        await workplaceCloudDeletionService.restoreCloudWorkplace(activeWorkplace.id);
        toast.success(CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess);
      }),
    [activeWorkplace.id, runSyncAction],
  );

  const onExportBackupForGenerationPause = useCallback(() => {
    AppNavigation.toDataManagementSettings('data-export');
  }, []);

  const onKeepLocalOnlyAfterGenerationPause = useCallback(
    () =>
      runSyncAction(setIsKeepingLocalOnly, async () => {
        await workplaceCloudDeletionService.keepLocalOnlyAfterGenerationPause(activeWorkplace.id);
        toast.success(CLOUD_ACCOUNT_STRINGS.keepLocalOnlyAfterGenerationPauseSuccess);
      }),
    [activeWorkplace.id, runSyncAction],
  );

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
        notifySettingsPatchFailure(AppConfig.strings.audit.entityLabels.workplace.toLowerCase());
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

  const removeFromThisDevice = useCallback(async () => {
    let isLast = false;
    const spaceLower = AppConfig.strings.audit.entityLabels.workplace.toLowerCase();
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
      title: CLOUD_ACCOUNT_STRINGS.removeFromDeviceConfirmTitle,
      message: CLOUD_ACCOUNT_STRINGS.removeFromDeviceConfirmMessage(activeWorkplace.name, isLast),
      confirmText: CLOUD_ACCOUNT_STRINGS.removeFromDeviceConfirmButton,
      destructive: true,
      requiredConfirmationValue: activeWorkplace.name,
      onConfirm: async () => {
        setDeletingWorkplaceId(activeWorkplace.id);
        try {
          const result = await workplaceCloudDeletionService.removeFromThisDevice(
            activeWorkplace.id,
            { deleteLocalWorkplace: deleteActiveWorkplace },
          );
          if (result.status === 'committed_with_warnings') {
            toast.warning(CLOUD_ACCOUNT_STRINGS.removeFromDeviceWarning);
          } else {
            toast.success(CLOUD_ACCOUNT_STRINGS.removeFromDeviceSuccess);
          }
        } catch {
          toast.error(CLOUD_ACCOUNT_STRINGS.removeFromDeviceError(spaceLower));
        } finally {
          setDeletingWorkplaceId(null);
        }
      },
    });
  }, [activeWorkplace, deleteActiveWorkplace]);

  const requestCloudDeletionReview = useCallback(async () => {
    try {
      const impact = await workplaceCloudDeletionService.inspectRemovalImpact(activeWorkplace.id);
      showCloudDeletionConfirm({
        workplaceName: activeWorkplace.name,
        impact,
        onConfirm: () => {
          void (async () => {
            setDeletingWorkplaceId(activeWorkplace.id);
            try {
              const { cloudDeletion } =
                await workplaceCloudDeletionService.deleteFromCloudAndThisDevice(
                  activeWorkplace.id,
                  { deleteLocalWorkplace: deleteActiveWorkplace },
                );
              toast.success(
                CLOUD_ACCOUNT_STRINGS.cloudDeleteSuccess(
                  new Date(cloudDeletion.deletionExpiresAt).toLocaleDateString(),
                ),
              );
            } catch (cause) {
              toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
            } finally {
              setDeletingWorkplaceId(null);
            }
          })();
        },
      });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
    }
  }, [activeWorkplace.id, activeWorkplace.name, deleteActiveWorkplace]);

  return {
    activeWorkplace,
    workplaceCurrency,
    currencies,
    onUpdateCurrency,
    safeToSpendDays,
    setSafeToSpendDays,
    autoSettlePeopleBalances,
    setAutoSettlePeopleBalances,
    isWorkplaceSynced: sync.isWorkplaceSynced,
    syncMode: sync.syncMode,
    lastSyncedAt: sync.lastSyncedAt,
    lastSyncError: sync.lastSyncError,
    syncPausedReason: sync.syncPausedReason,
    cloudDeletionExpiresAt: sync.cloudDeletionExpiresAt,
    openConflictCount: sync.openConflictCount,
    isSyncing,
    isRestoringCloud,
    isKeepingLocalOnly,
    onChangeSyncMode,
    onRetrySync,
    onRestoreCloudWorkplace,
    onExportBackupForGenerationPause,
    onKeepLocalOnlyAfterGenerationPause,
    onReviewSyncConflicts,
    updateWorkplaceDetails,
    deleteWorkplace,
    deletingWorkplaceId,
    removeFromThisDevice,
    requestCloudDeletionReview,
  };
}
