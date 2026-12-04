import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCurrencies } from '@/src/hooks/use-currencies';
import { useStsPreferences } from '@/src/hooks/useStsPreferences';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import {
  workplaceCloudDeletionService,
  workplaceConflictResolutionService,
  workplaceSyncWorker,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceRemovalImpact,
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
  cloudDeletionExpiresAt: number | null;
  isSyncing: boolean;
  isRestoringCloud: boolean;
  onChangeSyncMode: (mode: SyncMode) => Promise<void>;
  onRetrySync: () => Promise<void>;
  onRestoreCloudWorkplace: () => Promise<void>;
  openConflictCount: number;
  onReviewSyncConflicts: () => void;
  updateWorkplaceDetails: (name: string, icon: IconName) => Promise<boolean>;
  deleteWorkplace: () => void;
  removeFromThisDevice: () => void;
  requestCloudDeletionReview: () => Promise<void>;
  cloudDeleteReview: WorkplaceRemovalImpact | null;
  cancelCloudDeletion: () => void;
  confirmCloudDeletion: () => Promise<void>;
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
  const [syncMeta, setSyncMeta] = useState<{
    workplaceId: string;
    isWorkplaceSynced: boolean;
    syncMode: SyncMode;
    lastSyncedAt: number | null;
    lastSyncError: string | null;
    syncPausedReason: SyncPausedReason;
    cloudDeletionExpiresAt: number | null;
    openConflictCount: number;
  }>({
    workplaceId: activeWorkplaceId,
    isWorkplaceSynced: false,
    syncMode: 'off',
    lastSyncedAt: null,
    lastSyncError: null,
    syncPausedReason: null,
    cloudDeletionExpiresAt: null,
    openConflictCount: 0,
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRestoringCloud, setIsRestoringCloud] = useState(false);
  const [cloudDeleteReviewState, setCloudDeleteReviewState] = useState<{
    workplaceId: string;
    impact: WorkplaceRemovalImpact;
  } | null>(null);
  const [deletingWorkplaceId, setDeletingWorkplaceId] = useState<string | null>(null);

  const isCurrentWorkplaceMeta = syncMeta.workplaceId === activeWorkplaceId;
  const isWorkplaceSynced = isCurrentWorkplaceMeta ? syncMeta.isWorkplaceSynced : false;
  const syncMode = isCurrentWorkplaceMeta ? syncMeta.syncMode : 'off';
  const lastSyncedAt = isCurrentWorkplaceMeta ? syncMeta.lastSyncedAt : null;
  const lastSyncError = isCurrentWorkplaceMeta ? syncMeta.lastSyncError : null;
  const syncPausedReason = isCurrentWorkplaceMeta ? syncMeta.syncPausedReason : null;
  const cloudDeletionExpiresAt = isCurrentWorkplaceMeta ? syncMeta.cloudDeletionExpiresAt : null;
  const openConflictCount = isCurrentWorkplaceMeta ? syncMeta.openConflictCount : 0;
  const cloudDeleteReview =
    cloudDeleteReviewState?.workplaceId === activeWorkplaceId
      ? cloudDeleteReviewState.impact
      : null;

  useEffect(() => {
    let active = true;

    const patchMeta = (
      updater: (prev: {
        isWorkplaceSynced: boolean;
        syncMode: SyncMode;
        lastSyncedAt: number | null;
        lastSyncError: string | null;
        syncPausedReason: SyncPausedReason;
        cloudDeletionExpiresAt: number | null;
        openConflictCount: number;
      }) => Partial<{
        isWorkplaceSynced: boolean;
        syncMode: SyncMode;
        lastSyncedAt: number | null;
        lastSyncError: string | null;
        syncPausedReason: SyncPausedReason;
        cloudDeletionExpiresAt: number | null;
        openConflictCount: number;
      }>,
    ) => {
      setSyncMeta(prev => {
        const base =
          prev.workplaceId === activeWorkplaceId
            ? prev
            : {
                workplaceId: activeWorkplaceId,
                isWorkplaceSynced: false,
                syncMode: 'off' as SyncMode,
                lastSyncedAt: null,
                lastSyncError: null,
                syncPausedReason: null as SyncPausedReason,
                cloudDeletionExpiresAt: null,
                openConflictCount: 0,
              };
        return { ...base, ...updater(base) };
      });
    };

    const syncedSub = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(activeWorkplaceId)
      .subscribe({
        next: synced => {
          if (active) patchMeta(() => ({ isWorkplaceSynced: synced }));
        },
        error: () => {
          if (active) patchMeta(() => ({ isWorkplaceSynced: false }));
        },
      });

    const stateSub = workplaceSyncWorker.observeWorkplaceSyncState(activeWorkplaceId).subscribe({
      next: state => {
        if (!active) return;
        if (!state) {
          patchMeta(() => ({
            syncMode: 'off',
            lastSyncedAt: null,
            lastSyncError: null,
            syncPausedReason: null,
            cloudDeletionExpiresAt: null,
          }));
          return;
        }
        if (!state.cloudWorkplaceId) {
          patchMeta(() => ({
            isWorkplaceSynced: false,
            syncMode: 'off',
            lastSyncedAt: state.lastSyncedAt,
            lastSyncError: state.lastSyncError,
            syncPausedReason: state.syncPausedReason,
            cloudDeletionExpiresAt: state.cloudDeletionExpiresAt,
          }));
          return;
        }
        patchMeta(() => ({
          isWorkplaceSynced: true,
          syncMode: state.syncMode,
          lastSyncedAt: state.lastSyncedAt,
          lastSyncError: state.lastSyncError,
          syncPausedReason: state.syncPausedReason,
          cloudDeletionExpiresAt: state.cloudDeletionExpiresAt,
        }));
      },
      error: () => {
        if (!active) return;
        patchMeta(() => ({
          syncMode: 'off',
          lastSyncedAt: null,
          lastSyncError: null,
          syncPausedReason: null,
          cloudDeletionExpiresAt: null,
        }));
      },
    });

    const countSub = workplaceConflictResolutionService
      .observeOpenConflictCount(activeWorkplaceId)
      .subscribe({
        next: count => {
          if (active) patchMeta(() => ({ openConflictCount: count }));
        },
        error: () => {
          if (active) patchMeta(() => ({ openConflictCount: 0 }));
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
        } else if (result.skippedReason === 'deletion_pending') {
          toast.warning(CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel);
        } else if (result.skippedReason === 'cloud_expired') {
          toast.warning(CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel);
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
      } else if (result.skippedReason === 'deletion_pending') {
        toast.warning(CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel);
      } else if (result.skippedReason === 'cloud_expired') {
        toast.warning(CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel);
      } else {
        toast.success(CLOUD_ACCOUNT_STRINGS.syncSuccess);
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
    } finally {
      setIsSyncing(false);
    }
  }, [activeWorkplaceId]);

  const onRestoreCloudWorkplace = useCallback(async () => {
    setIsRestoringCloud(true);
    try {
      await workplaceCloudDeletionService.restoreCloudWorkplace(activeWorkplaceId);
      toast.success(CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error);
    } finally {
      setIsRestoringCloud(false);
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
            toast.warning(
              'Removed from this device, but some local cleanup steps had problems. Cloud copy remains available.',
            );
          } else {
            toast.success(CLOUD_ACCOUNT_STRINGS.removeFromDeviceSuccess);
          }
        } catch {
          toast.error(`Could not confirm whether the ${spaceLower} was removed from this device.`);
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
    isWorkplaceSynced,
    syncMode,
    lastSyncedAt,
    lastSyncError,
    syncPausedReason,
    cloudDeletionExpiresAt,
    isSyncing,
    isRestoringCloud,
    onChangeSyncMode,
    onRetrySync,
    onRestoreCloudWorkplace,
    openConflictCount,
    onReviewSyncConflicts,
    updateWorkplaceDetails,
    deleteWorkplace,
    removeFromThisDevice,
    requestCloudDeletionReview,
    cloudDeleteReview,
    cancelCloudDeletion,
    confirmCloudDeletion,
    deletingWorkplaceId,
  };
}
