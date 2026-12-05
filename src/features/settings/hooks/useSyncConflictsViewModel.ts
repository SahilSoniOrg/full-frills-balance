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
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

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

function useWorkplaceState<T>(scope: object, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [state, setState] = useState(() => ({ scope, value: initial }));
  const value = state.scope === scope ? state.value : initial;
  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    update => {
      setState(previous => {
        const current = previous.scope === scope ? previous.value : initial;
        return {
          scope,
          value: typeof update === 'function' ? (update as (value: T) => T)(current) : update,
        };
      });
    },
    [scope, initial],
  );
  return [value, setValue];
}

const EMPTY_CONFLICTS: PresentedSyncConflict[] = [];
const EMPTY_INVALIDATED_ACTIONS: PresentedInvalidatedAction[] = [];

export function useSyncConflictsViewModel(): SyncConflictsViewModel {
  const { workplaceId, activeWorkplace } = useWorkplace();
  const scope = useMemo(() => ({ workplaceId }), [workplaceId]);
  const activeScopeRef = useRef<object | null>(scope);
  useLayoutEffect(() => {
    activeScopeRef.current = scope;
    return () => {
      activeScopeRef.current = null;
    };
  }, [scope]);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useWorkplaceState(scope, false);
  const [openConflictCount, setOpenConflictCount] = useWorkplaceState(scope, 0);
  const [conflicts, setConflicts] = useWorkplaceState<PresentedSyncConflict[]>(
    scope,
    EMPTY_CONFLICTS,
  );
  const [loading, setLoading] = useWorkplaceState(scope, true);
  const [error, setError] = useWorkplaceState<string | null>(scope, null);
  const [notice, setNotice] = useWorkplaceState<SyncConflictsNotice | null>(scope, null);
  const [busyConflictId, setBusyConflictId] = useWorkplaceState<string | null>(scope, null);
  const [busyAction, setBusyAction] = useWorkplaceState<SyncConflictBusyAction>(scope, null);
  const [bulkBusy, setBulkBusy] = useWorkplaceState(scope, false);
  const [reconflictedConflictId, setReconflictedConflictId] = useWorkplaceState<string | null>(
    scope,
    null,
  );
  const [invalidatedActions, setInvalidatedActions] = useWorkplaceState<
    PresentedInvalidatedAction[]
  >(scope, EMPTY_INVALIDATED_ACTIONS);

  const mergeInvalidatedActions = useCallback(
    (incoming: readonly InvalidatedDependentAction[]) => {
      if (incoming.length === 0) return;
      const presented = incoming.map(presentInvalidatedDependentAction);
      setInvalidatedActions(prev => {
        const byActionId = new Map(prev.map(item => [item.actionId, item]));
        for (const item of presented) {
          byActionId.set(item.actionId, item);
        }
        return [...byActionId.values()];
      });
    },
    [setInvalidatedActions],
  );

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
        if (activeScopeRef.current !== scope) return;
        setIsWorkplaceSynced(synced);
        const presented = presentSyncConflicts(openRows);
        setConflicts(presented);
        setOpenConflictCount(presented.length);
      } catch (cause) {
        if (activeScopeRef.current !== scope) return;
        setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.loadError));
      } finally {
        if (activeScopeRef.current === scope) {
          setLoading(false);
        }
      }
    },
    [
      workplaceId,
      scope,
      setConflicts,
      setError,
      setIsWorkplaceSynced,
      setLoading,
      setOpenConflictCount,
    ],
  );

  // Subscribe to live sync state and open conflict count for this workplace.
  useEffect(() => {
    void loadConflicts({ showLoading: true });

    const syncedSub = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(workplaceId)
      .subscribe({
        next: synced => {
          if (activeScopeRef.current !== scope) return;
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
          if (activeScopeRef.current !== scope) return;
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
  }, [loadConflicts, workplaceId, scope, setIsWorkplaceSynced, setOpenConflictCount]);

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
          if (activeScopeRef.current !== scope) return;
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
          if (activeScopeRef.current !== scope) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (activeScopeRef.current === scope) {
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
      scope,
      setBusyAction,
      setBusyConflictId,
      setError,
      setNotice,
      setReconflictedConflictId,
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
          if (activeScopeRef.current !== scope) return;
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
          if (activeScopeRef.current !== scope) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (activeScopeRef.current === scope) {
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
      scope,
      setBusyAction,
      setBusyConflictId,
      setConflicts,
      setError,
      setNotice,
      setReconflictedConflictId,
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
        if (activeScopeRef.current !== scope) return;
        setBulkBusy(true);
        setError(null);
        setNotice(null);
        void workplaceConflictResolutionService
          .discardMyConflicts(targetWorkplaceId)
          .then(async result => {
            if (activeScopeRef.current !== scope) return;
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
            if (activeScopeRef.current !== scope) return;
            setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.discardError));
          })
          .finally(() => {
            if (activeScopeRef.current === scope) {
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
    scope,
    setBulkBusy,
    setError,
    setNotice,
    setReconflictedConflictId,
    workplaceId,
  ]);

  const onDismissInvalidatedActions = useCallback(() => {
    setInvalidatedActions([]);
  }, [setInvalidatedActions]);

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
