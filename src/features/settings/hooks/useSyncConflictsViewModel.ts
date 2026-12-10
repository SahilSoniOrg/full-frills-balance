import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm } from '@/src/services/feedback/alerts';
import {
  summarizeWorkplaceOutbox,
  workplaceConflictResolutionService,
} from '@/src/services/sync';
import {
  presentFailedSyncActions,
  presentSyncConflicts,
  type PresentedFailedAction,
  type PresentedSyncConflict,
} from '@/src/features/settings/utils/syncConflictPresentation';
import { useCallback, useEffect, useState } from 'react';
import { catchError, combineLatest, map, of, switchMap } from 'rxjs';

interface SyncConflictsNotice {
  tone: 'info' | 'warning' | 'error';
  message: string;
}

type SyncConflictBusyAction = 'keep_cloud' | 'keep_mine' | 'discard_all' | 'discard_failed' | null;
type ConflictResolutionChoice = 'cloud' | 'mine';

export interface SyncConflictsViewModel {
  workplaceName: string;
  isWorkplaceSynced: boolean;
  openConflictCount: number;
  totalIssueCount: number;
  blockedEditCount: number;
  conflicts: PresentedSyncConflict[];
  failedActions: PresentedFailedAction[];
  loading: boolean;
  error: string | null;
  notice: SyncConflictsNotice | null;
  busyConflictId: string | null;
  busyAction: SyncConflictBusyAction;
  retry: () => void;
  onKeepCloud: (conflictId: string) => void;
  onKeepMine: (conflictId: string) => void;
  onDiscardMyConflicts: () => void;
  onDiscardFailedAction: (actionId: string) => void;
  onOpenCloudAccount: () => void;
}

function formatConflictError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function noticeForMineOutcome(outcome: 'queued' | 'reconflicted'): SyncConflictsNotice {
  if (outcome === 'reconflicted') {
    return { tone: 'warning', message: SYNC_CONFLICTS_STRINGS.keepMineReconflicted };
  }
  return { tone: 'info', message: SYNC_CONFLICTS_STRINGS.keepMineQueued };
}

export function useSyncConflictsViewModel(): SyncConflictsViewModel {
  const { workplaceId, activeWorkplace } = useWorkplace();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [conflicts, setConflicts] = useState<PresentedSyncConflict[]>([]);
  const [failedActions, setFailedActions] = useState<PresentedFailedAction[]>([]);
  const [blockedEditCount, setBlockedEditCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SyncConflictsNotice | null>(null);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<SyncConflictBusyAction>(null);

  useEffect(() => {
    let active = true;
    const subscription = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(workplaceId)
      .pipe(
        switchMap(synced =>
          combineLatest([
            workplaceConflictResolutionService.observeOpenConflicts(workplaceId),
            workplaceConflictResolutionService.observeFailedValidationActions(workplaceId),
            workplaceConflictResolutionService.observeUnappliedActions(workplaceId),
          ]).pipe(
            map(([rows, failed, unapplied]) => ({
              synced,
              conflicts: presentSyncConflicts(rows),
              failedActions: presentFailedSyncActions(failed),
              blockedEditCount: summarizeWorkplaceOutbox(unapplied).blockedByConflictCount,
              error: null as string | null,
            })),
            catchError(cause =>
              of({
                synced,
                conflicts: [] as PresentedSyncConflict[],
                failedActions: [] as PresentedFailedAction[],
                blockedEditCount: 0,
                error: formatConflictError(cause, SYNC_CONFLICTS_STRINGS.loadError),
              }),
            ),
          ),
        ),
      )
      .subscribe({
        next: result => {
          if (!active) return;
          setIsWorkplaceSynced(result.synced);
          setConflicts(result.conflicts);
          setFailedActions(result.failedActions);
          setBlockedEditCount(result.blockedEditCount);
          setError(result.error);
          setLoading(false);
        },
        error: () => {
          if (!active) return;
          setError(SYNC_CONFLICTS_STRINGS.loadError);
          setLoading(false);
        },
      });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [workplaceId, refreshVersion]);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setRefreshVersion(version => version + 1);
  }, []);

  const resolveConflict = useCallback(
    (conflictId: string, choice: ConflictResolutionChoice) => {
      if (busyAction !== null) return;
      const action: Exclude<SyncConflictBusyAction, null> =
        choice === 'cloud' ? 'keep_cloud' : 'keep_mine';
      setBusyConflictId(conflictId);
      setBusyAction(action);
      setError(null);
      setNotice(null);

      const request =
        choice === 'cloud'
          ? workplaceConflictResolutionService.keepCloud(workplaceId, conflictId)
          : workplaceConflictResolutionService.keepMine(workplaceId, conflictId, {
              syncImmediately: true,
            });

      void request
        .then(result => {
          if (choice === 'cloud') {
            setNotice({
              tone: 'info',
              message: SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
            });
          } else if ('outcome' in result) {
            setNotice(noticeForMineOutcome(result.outcome));
          }
        })
        .catch(cause => {
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          setBusyConflictId(null);
          setBusyAction(null);
        });
    },
    [busyAction, workplaceId],
  );

  const onKeepCloud = useCallback(
    (conflictId: string) => resolveConflict(conflictId, 'cloud'),
    [resolveConflict],
  );

  const onKeepMine = useCallback(
    (conflictId: string) => resolveConflict(conflictId, 'mine'),
    [resolveConflict],
  );

  const onDiscardMyConflicts = useCallback(() => {
    if (busyAction !== null || conflicts.length === 0) return;
    confirm.show({
      title: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmTitle,
      message: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmMessage(conflicts.length),
      confirmText: SYNC_CONFLICTS_STRINGS.discardMyConflicts,
      destructive: true,
      onConfirm: () => {
        setBusyConflictId(null);
        setBusyAction('discard_all');
        setError(null);
        setNotice(null);

        void workplaceConflictResolutionService
          .discardMyConflicts(workplaceId)
          .then(res => {
            setNotice({
              tone: 'info',
              message: SYNC_CONFLICTS_STRINGS.discardMyConflictsSuccess(
                res.discardedConflictIds.length,
              ),
            });
          })
          .catch(cause => {
            setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
          })
          .finally(() => {
            setBusyAction(null);
          });
      },
    });
  }, [busyAction, conflicts.length, workplaceId]);

  const onDiscardFailedAction = useCallback(
    (actionId: string) => {
      const target = failedActions.find(action => action.actionId === actionId);
      if (busyAction !== null || !target) return;
      confirm.show({
        title: SYNC_CONFLICTS_STRINGS.discardFailedActionConfirmTitle,
        message: SYNC_CONFLICTS_STRINGS.discardFailedActionConfirmMessage,
        confirmText: SYNC_CONFLICTS_STRINGS.discardFailedAction,
        destructive: true,
        onConfirm: () => {
          setBusyConflictId(actionId);
          setBusyAction('discard_failed');
          setError(null);
          setNotice(null);
          void workplaceConflictResolutionService
            .discardFailedValidationAction(workplaceId, actionId)
            .then(() => {
              setNotice({
                tone: 'info',
                message: SYNC_CONFLICTS_STRINGS.discardFailedActionSuccess,
              });
            })
            .catch(cause => {
              setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
            })
            .finally(() => {
              setBusyConflictId(null);
              setBusyAction(null);
            });
        },
      });
    },
    [busyAction, failedActions, workplaceId],
  );

  const onOpenCloudAccount = useCallback(() => {
    AppNavigation.toCloudAccount();
  }, []);

  return {
    workplaceName: activeWorkplace.name,
    isWorkplaceSynced,
    openConflictCount: conflicts.length,
    totalIssueCount: conflicts.length + failedActions.length,
    blockedEditCount,
    conflicts,
    failedActions,
    loading,
    error,
    notice,
    busyConflictId,
    busyAction,
    retry,
    onKeepCloud,
    onKeepMine,
    onDiscardMyConflicts,
    onDiscardFailedAction,
    onOpenCloudAccount,
  };
}
