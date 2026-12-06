import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { useCurrencies } from '@/src/hooks/use-currencies';
import { useStsPreferences } from '@/src/hooks/useStsPreferences';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import {
  workplaceCloudDeletionService,
  workplaceConflictResolutionService,
  workplaceSyncWorker,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceRemovalImpact,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { IconName } from '@/src/types/domainIcons';
import type { PlainCurrency, PlainWorkplace } from '@/src/types/plainDtos';
import type { WorkplaceId } from '@/src/types/ids';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { catchError, combineLatest, of } from 'rxjs';

export interface WorkplaceSyncSettingsSlice {
  isWorkplaceSynced: boolean;
  syncMode: SyncMode;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  openConflictCount: number;
  isSyncing: boolean;
  isRestoringCloud: boolean;
  onChangeSyncMode: (mode: SyncMode) => Promise<void>;
  onRetrySync: () => Promise<void>;
  onRestoreCloudWorkplace: () => Promise<void>;
  onReviewSyncConflicts: () => void;
}

export interface WorkplaceSettingsViewModel extends WorkplaceSyncSettingsSlice {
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
  removeFromThisDevice: () => void;
  requestCloudDeletionReview: () => Promise<void>;
  cloudDeleteReview: WorkplaceRemovalImpact | null;
  cancelCloudDeletion: () => void;
  confirmCloudDeletion: () => Promise<void>;
  deletingWorkplaceId: string | null;
}

interface SyncMetaState {
  workplaceId: WorkplaceId;
  isWorkplaceSynced: boolean;
  syncMode: SyncMode;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  openConflictCount: number;
}

function emptySyncMeta(workplaceId: WorkplaceId): SyncMetaState {
  return {
    workplaceId,
    isWorkplaceSynced: false,
    syncMode: 'off',
    lastSyncedAt: null,
    lastSyncError: null,
    syncPausedReason: null,
    cloudDeletionExpiresAt: null,
    openConflictCount: 0,
  };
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
  const [syncMeta, setSyncMeta] = useState<SyncMetaState>(() => emptySyncMeta(activeWorkplace.id));
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRestoringCloud, setIsRestoringCloud] = useState(false);
  const [cloudDeleteReviewState, setCloudDeleteReviewState] = useState<{
    workplaceId: WorkplaceId;
    impact: WorkplaceRemovalImpact;
  } | null>(null);

  const meta =
    syncMeta.workplaceId === activeWorkplace.id ? syncMeta : emptySyncMeta(activeWorkplace.id);
  const cloudDeleteReview =
    cloudDeleteReviewState?.workplaceId === activeWorkplace.id
      ? cloudDeleteReviewState.impact
      : null;

  useEffect(() => {
    let active = true;
    const workplaceId = activeWorkplace.id;
    const sub = combineLatest([
      workplaceConflictResolutionService
        .observeIsWorkplaceSynced(workplaceId)
        .pipe(catchError(() => of(false))),
      workplaceSyncWorker.observeWorkplaceSyncState(workplaceId).pipe(catchError(() => of(null))),
      workplaceConflictResolutionService
        .observeOpenConflictCount(workplaceId)
        .pipe(catchError(() => of(0))),
    ]).subscribe(([syncedFlag, state, openConflictCount]) => {
      if (!active) return;
      if (!state) {
        setSyncMeta({
          ...emptySyncMeta(workplaceId),
          isWorkplaceSynced: syncedFlag,
          openConflictCount,
        });
        return;
      }
      setSyncMeta({
        workplaceId,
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
        const notice = syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncSuccess, {
          handleSyncOff: true,
          handleAuthRequired: true,
        });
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
    setCloudDeleteReviewState(null);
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
      setCloudDeleteReviewState({ workplaceId: activeWorkplace.id, impact });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
    }
  }, [activeWorkplace.id]);

  const cancelCloudDeletion = useCallback(() => {
    setCloudDeleteReviewState(null);
  }, []);

  const confirmCloudDeletion = useCallback(async () => {
    if (!cloudDeleteReview) return;
    setDeletingWorkplaceId(activeWorkplace.id);
    try {
      const { cloudDeletion } = await workplaceCloudDeletionService.deleteFromCloudAndThisDevice(
        activeWorkplace.id,
        { deleteLocalWorkplace: deleteActiveWorkplace },
      );
      setCloudDeleteReviewState(null);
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
  }, [activeWorkplace.id, cloudDeleteReview, deleteActiveWorkplace]);

  return {
    activeWorkplace,
    workplaceCurrency,
    currencies,
    onUpdateCurrency,
    safeToSpendDays,
    setSafeToSpendDays,
    autoSettlePeopleBalances,
    setAutoSettlePeopleBalances,
    isWorkplaceSynced: meta.isWorkplaceSynced,
    syncMode: meta.syncMode,
    lastSyncedAt: meta.lastSyncedAt,
    lastSyncError: meta.lastSyncError,
    syncPausedReason: meta.syncPausedReason,
    cloudDeletionExpiresAt: meta.cloudDeletionExpiresAt,
    openConflictCount: meta.openConflictCount,
    isSyncing,
    isRestoringCloud,
    onChangeSyncMode,
    onRetrySync,
    onRestoreCloudWorkplace,
    onReviewSyncConflicts,
    updateWorkplaceDetails,
    deleteWorkplace,
    deletingWorkplaceId,
    removeFromThisDevice,
    requestCloudDeletionReview,
    cloudDeleteReview,
    cancelCloudDeletion,
    confirmCloudDeletion,
  };
}
