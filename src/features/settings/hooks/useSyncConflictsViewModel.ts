import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm } from '@/src/services/feedback/alerts';
import {
  SyncConflictAlreadyResolvedError,
  SyncConflictInvariantError,
  SyncConflictNotFoundError,
  workplaceConflictResolutionService,
  type InvalidatedDependentAction,
} from '@/src/services/sync';
import {
  presentInvalidatedDependentAction,
  presentSyncConflict,
  presentSyncConflicts,
  type PresentedInvalidatedAction,
  type PresentedSyncConflict,
} from '@/src/features/settings/utils/syncConflictPresentation';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface SyncConflictsNotice {
  tone: 'info' | 'warning' | 'error';
  message: string;
}

export type SyncConflictBusyAction = 'keep_cloud' | 'keep_mine' | null;

export interface SyncConflictsViewModel {
  workplaceName: string;
  isWorkplaceSynced: boolean;
  openConflictCount: number;
  conflicts: PresentedSyncConflict[];
  loading: boolean;
  error: string | null;
  notice: SyncConflictsNotice | null;
  busyConflictId: string | null;
  busyAction: SyncConflictBusyAction;
  bulkBusy: boolean;
  reconflictedConflictId: string | null;
  invalidatedActions: PresentedInvalidatedAction[];
  retry: () => void;
  onKeepCloud: (conflictId: string) => void;
  onKeepMine: (conflictId: string) => void;
  onDiscardMyConflicts: () => void;
  onDismissInvalidatedActions: () => void;
  onOpenCloudAccount: () => void;
}

function formatConflictError(cause: unknown, fallback: string): string {
  if (
    cause instanceof SyncConflictInvariantError ||
    cause instanceof SyncConflictAlreadyResolvedError ||
    cause instanceof SyncConflictNotFoundError
  ) {
    return cause.message;
  }
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export function useSyncConflictsViewModel(): SyncConflictsViewModel {
  const { workplaceId, activeWorkplace } = useWorkplace();
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [openConflictCount, setOpenConflictCount] = useState(0);
  const [conflicts, setConflicts] = useState<PresentedSyncConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SyncConflictsNotice | null>(null);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<SyncConflictBusyAction>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [reconflictedConflictId, setReconflictedConflictId] = useState<string | null>(null);
  const [invalidatedActions, setInvalidatedActions] = useState<PresentedInvalidatedAction[]>([]);
  const activeWorkplaceRef = useRef(workplaceId);
  activeWorkplaceRef.current = workplaceId;

  const mergeInvalidatedActions = useCallback((incoming: readonly InvalidatedDependentAction[]) => {
    if (incoming.length === 0) return;
    const presented = incoming.map(presentInvalidatedDependentAction);
    setInvalidatedActions(prev => {
      const byActionId = new Map(prev.map(item => [item.actionId, item]));
      for (const item of presented) {
        byActionId.set(item.actionId, item);
      }
      return [...byActionId.values()];
    });
  }, []);

  const loadConflicts = useCallback(
    async (options?: { showLoading?: boolean }) => {
      const targetWorkplaceId = workplaceId;
      if (options?.showLoading !== false) setLoading(true);
      setError(null);
      try {
        const [synced, openRows] = await Promise.all([
          workplaceConflictResolutionService.isWorkplaceSynced(targetWorkplaceId),
          workplaceConflictResolutionService.listOpenConflicts(targetWorkplaceId),
        ]);
        if (activeWorkplaceRef.current !== targetWorkplaceId) return;
        setIsWorkplaceSynced(synced);
        const presented = presentSyncConflicts(openRows);
        setConflicts(presented);
        setOpenConflictCount(presented.length);
      } catch (cause) {
        if (activeWorkplaceRef.current !== targetWorkplaceId) return;
        setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.loadError));
      } finally {
        if (activeWorkplaceRef.current === targetWorkplaceId) {
          setLoading(false);
        }
      }
    },
    [workplaceId],
  );

  // Reset workplace-scoped state and subscribe to live sync state + open conflict count.
  useEffect(() => {
    setError(null);
    setNotice(null);
    setBusyConflictId(null);
    setBusyAction(null);
    setBulkBusy(false);
    setReconflictedConflictId(null);
    setInvalidatedActions([]);

    void loadConflicts({ showLoading: true });

    const syncedSub = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(workplaceId)
      .subscribe({
        next: synced => {
          if (activeWorkplaceRef.current !== workplaceId) return;
          setIsWorkplaceSynced(synced);
        },
        error: () => {
          // Initial load handles error display cleanly.
        },
      });

    let firstCountEmission = true;
    const countSub = workplaceConflictResolutionService
      .observeOpenConflictCount(workplaceId)
      .subscribe({
        next: count => {
          if (activeWorkplaceRef.current !== workplaceId) return;
          setOpenConflictCount(count);
          if (firstCountEmission) {
            firstCountEmission = false;
            return;
          }
          void loadConflicts({ showLoading: false });
        },
        error: () => {
          // Initial load handles error display cleanly.
        },
      });

    return () => {
      syncedSub.unsubscribe();
      countSub.unsubscribe();
    };
  }, [loadConflicts, workplaceId]);

  const retry = useCallback(() => {
    void loadConflicts({ showLoading: true });
  }, [loadConflicts]);

  const onKeepCloud = useCallback(
    (conflictId: string) => {
      if (busyConflictId !== null || bulkBusy) return;
      const targetWorkplaceId = workplaceId;
      setBusyConflictId(conflictId);
      setBusyAction('keep_cloud');
      setError(null);
      setNotice(null);

      void workplaceConflictResolutionService
        .keepCloud(targetWorkplaceId, conflictId)
        .then(async result => {
          if (activeWorkplaceRef.current !== targetWorkplaceId) return;
          if (reconflictedConflictId === conflictId) {
            setReconflictedConflictId(null);
          }
          mergeInvalidatedActions(result.invalidatedActions);
          setNotice({
            tone: result.invalidatedActions.length > 0 ? 'warning' : 'info',
            message: SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
          });
          await loadConflicts({ showLoading: false });
        })
        .catch(cause => {
          if (activeWorkplaceRef.current !== targetWorkplaceId) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (activeWorkplaceRef.current === targetWorkplaceId) {
            setBusyConflictId(null);
            setBusyAction(null);
          }
        });
    },
    [
      bulkBusy,
      busyConflictId,
      loadConflicts,
      mergeInvalidatedActions,
      reconflictedConflictId,
      workplaceId,
    ],
  );

  const onKeepMine = useCallback(
    (conflictId: string) => {
      if (busyConflictId !== null || bulkBusy) return;
      const targetWorkplaceId = workplaceId;
      setBusyConflictId(conflictId);
      setBusyAction('keep_mine');
      setError(null);
      setNotice(null);

      void workplaceConflictResolutionService
        .keepMine(targetWorkplaceId, conflictId, { syncImmediately: true })
        .then(async result => {
          if (activeWorkplaceRef.current !== targetWorkplaceId) return;
          mergeInvalidatedActions(result.invalidatedActions);

          if (result.outcome === 'reconflicted' && result.newerConflict) {
            const presentedNewer = presentSyncConflict(result.newerConflict);
            setReconflictedConflictId(result.newerConflict.conflictId);
            setNotice({
              tone: 'warning',
              message: SYNC_CONFLICTS_STRINGS.keepMineReconflicted,
            });
            if (presentedNewer) {
              setConflicts(prev => {
                const exists = prev.some(item => item.conflictId === conflictId);
                if (exists) {
                  return prev.map(item => (item.conflictId === conflictId ? presentedNewer : item));
                }
                return [presentedNewer, ...prev];
              });
            }
            await loadConflicts({ showLoading: false });
            return;
          }

          if (reconflictedConflictId === conflictId) {
            setReconflictedConflictId(null);
          }

          setNotice({
            tone: result.invalidatedActions.length > 0 ? 'warning' : 'info',
            message:
              result.outcome === 'applied'
                ? SYNC_CONFLICTS_STRINGS.keepMineApplied
                : SYNC_CONFLICTS_STRINGS.keepMineQueued,
          });
          await loadConflicts({ showLoading: false });
        })
        .catch(cause => {
          if (activeWorkplaceRef.current !== targetWorkplaceId) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (activeWorkplaceRef.current === targetWorkplaceId) {
            setBusyConflictId(null);
            setBusyAction(null);
          }
        });
    },
    [
      bulkBusy,
      busyConflictId,
      loadConflicts,
      mergeInvalidatedActions,
      reconflictedConflictId,
      workplaceId,
    ],
  );

  const onDiscardMyConflicts = useCallback(() => {
    if (busyConflictId !== null || bulkBusy || conflicts.length === 0) return;
    const targetWorkplaceId = workplaceId;
    const count = conflicts.length;

    confirm.show({
      title: SYNC_CONFLICTS_STRINGS.discardConfirmTitle,
      message: SYNC_CONFLICTS_STRINGS.discardConfirmMessage(activeWorkplace.name, count),
      confirmText: SYNC_CONFLICTS_STRINGS.discardConfirmAction,
      cancelText: SYNC_CONFLICTS_STRINGS.discardCancelAction,
      destructive: true,
      onConfirm: () => {
        setBulkBusy(true);
        setError(null);
        setNotice(null);
        void workplaceConflictResolutionService
          .discardMyConflicts(targetWorkplaceId)
          .then(async result => {
            if (activeWorkplaceRef.current !== targetWorkplaceId) return;
            setReconflictedConflictId(null);
            mergeInvalidatedActions(result.invalidatedActions);
            setNotice({
              tone: result.invalidatedActions.length > 0 ? 'warning' : 'info',
              message: SYNC_CONFLICTS_STRINGS.discardSuccess(
                result.discardedConflictIds.length,
                result.preservedActionIds.length,
              ),
            });
            await loadConflicts({ showLoading: false });
          })
          .catch(cause => {
            if (activeWorkplaceRef.current !== targetWorkplaceId) return;
            setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.discardError));
          })
          .finally(() => {
            if (activeWorkplaceRef.current === targetWorkplaceId) {
              setBulkBusy(false);
            }
          });
      },
    });
  }, [
    activeWorkplace.name,
    bulkBusy,
    busyConflictId,
    conflicts.length,
    loadConflicts,
    mergeInvalidatedActions,
    workplaceId,
  ]);

  const onDismissInvalidatedActions = useCallback(() => {
    setInvalidatedActions([]);
  }, []);

  const onOpenCloudAccount = useCallback(() => {
    AppNavigation.toCloudAccount();
  }, []);

  return {
    workplaceName: activeWorkplace.name,
    isWorkplaceSynced,
    openConflictCount,
    conflicts,
    loading,
    error,
    notice,
    busyConflictId,
    busyAction,
    bulkBusy,
    reconflictedConflictId,
    invalidatedActions,
    retry,
    onKeepCloud,
    onKeepMine,
    onDiscardMyConflicts,
    onDismissInvalidatedActions,
    onOpenCloudAccount,
  };
}
