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
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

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
  const mountedRef = useRef(true);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [conflicts, setConflicts] = useState<PresentedSyncConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SyncConflictsNotice | null>(null);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<SyncConflictBusyAction>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [reconflictedConflictId, setReconflictedConflictId] = useState<string | null>(null);
  const [invalidatedActions, setInvalidatedActions] = useState<PresentedInvalidatedAction[]>([]);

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

  const loadConflicts = useCallback(async () => {
    try {
      const [synced, openRows] = await Promise.all([
        workplaceConflictResolutionService.isWorkplaceSynced(workplaceId),
        workplaceConflictResolutionService.listOpenConflicts(workplaceId),
      ]);
      if (!mountedRef.current) return;
      setIsWorkplaceSynced(synced);
      setConflicts(presentSyncConflicts(openRows));
      setError(null);
    } catch (cause) {
      if (!mountedRef.current) return;
      setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.loadError));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [workplaceId]);

  // Subscribe to live sync state and open conflict count for this workplace.
  useEffect(() => {
    const syncedSub = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(workplaceId)
      .subscribe({
        next: synced => {
          if (!mountedRef.current) return;
          setIsWorkplaceSynced(synced);
        },
        error: () => {
          // Initial load handles error display cleanly.
        },
      });

    const refresh = () => {
      if (mountedRef.current) void loadConflicts();
    };
    const countSub = workplaceConflictResolutionService
      .observeOpenConflictCount(workplaceId)
      .subscribe({ next: refresh, error: refresh });

    return () => {
      syncedSub.unsubscribe();
      countSub.unsubscribe();
    };
  }, [loadConflicts, workplaceId]);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    void loadConflicts();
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
          if (!mountedRef.current) return;
          if (reconflictedConflictId === conflictId) {
            setReconflictedConflictId(null);
          }
          mergeInvalidatedActions(result.invalidatedActions);
          setNotice({
            tone: result.invalidatedActions.length > 0 ? 'warning' : 'info',
            message: SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
          });
          await loadConflicts();
        })
        .catch(cause => {
          if (!mountedRef.current) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (mountedRef.current) {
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
          if (!mountedRef.current) return;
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
            await loadConflicts();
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
          await loadConflicts();
        })
        .catch(cause => {
          if (!mountedRef.current) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (mountedRef.current) {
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
        if (!mountedRef.current) return;
        setBulkBusy(true);
        setError(null);
        setNotice(null);
        void workplaceConflictResolutionService
          .discardMyConflicts(targetWorkplaceId)
          .then(async result => {
            if (!mountedRef.current) return;
            setReconflictedConflictId(null);
            mergeInvalidatedActions(result.invalidatedActions);
            setNotice({
              tone: result.invalidatedActions.length > 0 ? 'warning' : 'info',
              message: SYNC_CONFLICTS_STRINGS.discardSuccess(
                result.discardedConflictIds.length,
                result.preservedActionIds.length,
              ),
            });
            await loadConflicts();
          })
          .catch(cause => {
            if (!mountedRef.current) return;
            setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.discardError));
          })
          .finally(() => {
            if (mountedRef.current) {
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
    openConflictCount: conflicts.length,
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
