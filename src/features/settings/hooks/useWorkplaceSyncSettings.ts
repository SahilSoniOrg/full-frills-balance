import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm, toast } from '@/src/services/feedback/alerts';
import {
  workplaceCloudDeletionService,
  workplaceConflictResolutionService,
  workplaceSyncWorker,
  type IncrementalSyncRunResult,
  type LocalDeleteWorkplaceResult,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceRemovalImpact,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { WorkplaceId } from '@/src/types/ids';
import type { PlainWorkplace } from '@/src/types/plainDtos';
import { useCallback, useEffect, useState } from 'react';
import { catchError, combineLatest, of } from 'rxjs';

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

function toastForSyncOutcome(
  result: IncrementalSyncRunResult,
  successMessage: string,
  options?: { handleSyncOff?: boolean; handleAuthRequired?: boolean },
): void {
  if (result.pausedForUnsupportedContract || result.skippedReason === 'update_required') {
    toast.warning(CLOUD_ACCOUNT_STRINGS.updateRequiredToSync);
  } else if (options?.handleSyncOff && result.skippedReason === 'sync_off') {
    toast.info(CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel);
  } else if (options?.handleAuthRequired && result.skippedReason === 'auth_required') {
    toast.warning(CLOUD_ACCOUNT_STRINGS.authRequiredToSync);
  } else if (result.skippedReason === 'deletion_pending') {
    toast.warning(CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel);
  } else if (result.skippedReason === 'cloud_expired') {
    toast.warning(CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel);
  } else {
    toast.success(successMessage);
  }
}

export function useWorkplaceSyncSettings(params: {
  activeWorkplace: PlainWorkplace;
  deleteActiveWorkplace: (id: WorkplaceId) => Promise<LocalDeleteWorkplaceResult>;
  setDeletingWorkplaceId: (id: string | null) => void;
}) {
  const { activeWorkplace, deleteActiveWorkplace, setDeletingWorkplaceId } = params;
  const activeWorkplaceId = activeWorkplace.id;

  const [syncMeta, setSyncMeta] = useState<SyncMetaState>(() => emptySyncMeta(activeWorkplaceId));
  const [isSyncing, setIsSyncing] = useState(false);
  const [isRestoringCloud, setIsRestoringCloud] = useState(false);
  const [cloudDeleteReviewState, setCloudDeleteReviewState] = useState<{
    workplaceId: WorkplaceId;
    impact: WorkplaceRemovalImpact;
  } | null>(null);

  const meta =
    syncMeta.workplaceId === activeWorkplaceId ? syncMeta : emptySyncMeta(activeWorkplaceId);
  const cloudDeleteReview =
    cloudDeleteReviewState?.workplaceId === activeWorkplaceId
      ? cloudDeleteReviewState.impact
      : null;

  useEffect(() => {
    let active = true;
    const sub = combineLatest([
      workplaceConflictResolutionService
        .observeIsWorkplaceSynced(activeWorkplaceId)
        .pipe(catchError(() => of(false))),
      workplaceSyncWorker
        .observeWorkplaceSyncState(activeWorkplaceId)
        .pipe(catchError(() => of(null))),
      workplaceConflictResolutionService
        .observeOpenConflictCount(activeWorkplaceId)
        .pipe(catchError(() => of(0))),
    ]).subscribe(([syncedFlag, state, openConflictCount]) => {
      if (!active) return;
      if (!state) {
        setSyncMeta({
          ...emptySyncMeta(activeWorkplaceId),
          isWorkplaceSynced: syncedFlag,
          openConflictCount,
        });
        return;
      }
      setSyncMeta({
        workplaceId: activeWorkplaceId,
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
  }, [activeWorkplaceId]);

  const onChangeSyncMode = useCallback(
    async (mode: SyncMode) => {
      setIsSyncing(true);
      try {
        const result = await workplaceSyncWorker.setSyncMode(activeWorkplaceId, mode);
        if (mode === 'off') {
          toast.info(CLOUD_ACCOUNT_STRINGS.syncPausedNotice);
        } else {
          toastForSyncOutcome(result, CLOUD_ACCOUNT_STRINGS.syncResumedNotice);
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
      toastForSyncOutcome(result, CLOUD_ACCOUNT_STRINGS.syncSuccess, {
        handleSyncOff: true,
        handleAuthRequired: true,
      });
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
  }, [activeWorkplace, deleteActiveWorkplace, setDeletingWorkplaceId]);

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
  }, [activeWorkplace.id, cloudDeleteReview, deleteActiveWorkplace, setDeletingWorkplaceId]);

  return {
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
    removeFromThisDevice,
    requestCloudDeletionReview,
    cloudDeleteReview,
    cancelCloudDeletion,
    confirmCloudDeletion,
  };
}
