import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm } from '@/src/services/feedback/alerts';
import { workplaceConflictResolutionService } from '@/src/services/sync';
import {
  presentFailedSyncActions,
  presentSyncConflicts,
  type PresentedFailedAction,
  type PresentedSyncConflict,
} from '@/src/features/settings/utils/syncConflictPresentation';
import { useCallback, useEffect, useState } from 'react';
import { catchError, combineLatest, from, map, of, switchMap } from 'rxjs';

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

function noticeForMineOutcome(
  outcome: 'applied' | 'queued' | 'reconflicted',
  invalidatedCount: number,
): SyncConflictsNotice {
  if (outcome === 'reconflicted') {
    return { tone: 'warning', message: SYNC_CONFLICTS_STRINGS.keepMineReconflicted };
  }
  const base =
    outcome === 'applied'
      ? SYNC_CONFLICTS_STRINGS.keepMineApplied
      : SYNC_CONFLICTS_STRINGS.keepMineQueued;
  return {
    tone: invalidatedCount > 0 ? 'warning' : 'info',
    message: base,
  };
}

export function useSyncConflictsViewModel(): SyncConflictsViewModel {
  const { workplaceId, activeWorkplace } = useWorkplace();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [conflicts, setConflicts] = useState<PresentedSyncConflict[]>([]);
  const [failedActions, setFailedActions] = useState<PresentedFailedAction[]>([]);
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
            from(workplaceConflictResolutionService.listOpenConflicts(workplaceId)),
            workplaceConflictResolutionService.observeFailedValidationActions(workplaceId),
          ]).pipe(
            map(([rows, failed]) => ({
              synced,
              conflicts: presentSyncConflicts(rows),
              failedActions: presentFailedSyncActions(failed),
              error: null as string | null,
            })),
            catchError(cause =>
              of({
                synced,
                conflicts: [] as PresentedSyncConflict[],
                failedActions: [] as PresentedFailedAction[],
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
        .then(async result => {
          const invalidatedCount =
            'invalidatedActions' in result ? result.invalidatedActions.length : 0;
          if (choice === 'cloud') {
            setNotice({
              tone: invalidatedCount > 0 ? 'warning' : 'info',
              message: SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
            });
          } else if ('outcome' in result) {
            setNotice(noticeForMineOutcome(result.outcome, invalidatedCount));
          }
          setRefreshVersion(version => version + 1);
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
              tone: res.invalidatedActions.length > 0 ? 'warning' : 'info',
              message: SYNC_CONFLICTS_STRINGS.discardMyConflictsSuccess(
                res.discardedConflictIds.length,
              ),
            });
            setRefreshVersion(version => version + 1);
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
      const proposal = target.isLocalOnlyDivergence;
      confirm.show({
        title: proposal
          ? SYNC_CONFLICTS_STRINGS.discardPreservedProposalConfirmTitle
          : SYNC_CONFLICTS_STRINGS.discardFailedActionConfirmTitle,
        message: proposal
          ? SYNC_CONFLICTS_STRINGS.discardPreservedProposalConfirmMessage
          : SYNC_CONFLICTS_STRINGS.discardFailedActionConfirmMessage,
        confirmText: proposal
          ? SYNC_CONFLICTS_STRINGS.discardPreservedProposal
          : SYNC_CONFLICTS_STRINGS.discardFailedAction,
        destructive: true,
        onConfirm: () => {
          setBusyConflictId(actionId);
          setBusyAction('discard_failed');
          setError(null);
          setNotice(null);
          void workplaceConflictResolutionService
            .discardFailedValidationAction(workplaceId, actionId)
            .then(res => {
              const invalidatedCount = res.invalidatedActions.length;
              setNotice({
                tone: invalidatedCount > 0 ? 'warning' : 'info',
                message: proposal
                  ? invalidatedCount > 0
                    ? SYNC_CONFLICTS_STRINGS.discardPreservedProposalInvalidated(invalidatedCount)
                    : SYNC_CONFLICTS_STRINGS.discardPreservedProposalSuccess
                  : invalidatedCount > 0
                    ? SYNC_CONFLICTS_STRINGS.discardFailedActionInvalidated(invalidatedCount)
                    : SYNC_CONFLICTS_STRINGS.discardFailedActionSuccess,
              });
              setRefreshVersion(version => version + 1);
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
