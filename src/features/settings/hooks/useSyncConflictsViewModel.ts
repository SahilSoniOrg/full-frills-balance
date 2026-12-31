import { conflictScopeFingerprint } from '@/src/services/sync/WorkplaceConflictResolutionService';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { useWorkplaceSyncStatus } from '@/src/hooks/useSyncStatus';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm } from '@/src/services/feedback/alerts';
import { summarizeWorkplaceOutbox, workplaceConflictResolutionService } from '@/src/services/sync';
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
  actionId?: string;
}

type SyncConflictBusyAction = 'keep_cloud' | 'keep_mine' | 'discard_all' | null;
type ConflictResolutionChoice = 'cloud' | 'mine';

export interface SyncConflictsViewModel {
  recoveryState?: 'review' | 'pending' | 'paused' | 'complete';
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
  onOpenCloudAccount: () => void;
  onRepairFailedAction: (actionId: string, index: number) => void;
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
  const status = useWorkplaceSyncStatus(workplaceId);
  const [reviewSpace, setReviewSpace] = useState<string | null>(null);
  const [unappliedCount, setUnappliedCount] = useState(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [allScope, setAllScope] = useState('');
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
              unappliedCount: unapplied.length,
              conflicts: presentSyncConflicts(rows, unapplied),
              allScope: conflictScopeFingerprint(rows, unapplied),
              failedActions: presentFailedSyncActions(failed),
              blockedEditCount: summarizeWorkplaceOutbox(unapplied).blockedByConflictCount,
              error: null as string | null,
            })),
            catchError(cause =>
              of({
                synced,
                unappliedCount: 0,
                conflicts: [] as PresentedSyncConflict[],
                allScope: '',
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
          setUnappliedCount(result.unappliedCount);
          if (result.conflicts.some(item => item.recovery)) setReviewSpace(workplaceId);
          setAllScope(result.allScope);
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
      const conflict = conflicts.find(item => item.conflictId === conflictId);
      if (
        busyAction !== null ||
        !conflict?.reviewable ||
        (choice === 'mine' && !conflict.supportsKeepMine)
      )
        return;
      const action: Exclude<SyncConflictBusyAction, null> =
        choice === 'cloud' ? 'keep_cloud' : 'keep_mine';
      setBusyConflictId(conflictId);
      setBusyAction(action);
      setError(null);
      setNotice(null);

      const request =
        choice === 'cloud'
          ? workplaceConflictResolutionService.keepCloud(
              workplaceId,
              conflictId,
              conflict.scopeFingerprint,
            )
          : workplaceConflictResolutionService.keepMine(workplaceId, conflictId, {
              syncImmediately: true,
              reviewedScope: conflict.scopeFingerprint,
            });

      void request
        .then(result => {
          if (choice === 'cloud') {
            setNotice({
              tone: 'info',
              actionId: conflictId,
              message: conflict.recovery
                ? (conflict.groupSize ?? 1) > 1
                  ? SYNC_CONFLICTS_STRINGS.discardedGroup
                  : SYNC_CONFLICTS_STRINGS.discardedLocal
                : SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
            });
          } else if ('outcome' in result) {
            setNotice(
              conflict.recovery && result.outcome === 'queued'
                ? {
                    tone: 'info',
                    message: SYNC_CONFLICTS_STRINGS.savedForSync,
                    actionId: conflictId,
                  }
                : { ...noticeForMineOutcome(result.outcome), actionId: conflictId },
            );
          }
        })
        .catch(cause => {
          setNotice({
            tone: 'error',
            actionId: conflictId,
            message: formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError),
          });
        })
        .finally(() => {
          setBusyConflictId(null);
          setBusyAction(null);
        });
    },
    [busyAction, conflicts, workplaceId],
  );

  const onKeepCloud = useCallback(
    (conflictId: string) => {
      const conflict = conflicts.find(item => item.conflictId === conflictId);
      if (conflict?.recovery && conflict.groupSize && conflict.groupSize > 1) {
        confirm.show({
          title: SYNC_CONFLICTS_STRINGS.discardGroupTitle,
          message: SYNC_CONFLICTS_STRINGS.discardGroupBody(conflict.groupSize),
          confirmText: SYNC_CONFLICTS_STRINGS.discardGroup,
          destructive: true,
          onConfirm: () => resolveConflict(conflictId, 'cloud'),
        });
        return;
      }
      resolveConflict(conflictId, 'cloud');
    },
    [conflicts, resolveConflict],
  );

  const onKeepMine = useCallback(
    (conflictId: string) => resolveConflict(conflictId, 'mine'),
    [resolveConflict],
  );

  const onDiscardMyConflicts = useCallback(() => {
    if (
      busyAction !== null ||
      conflicts.length === 0 ||
      conflicts.some(conflict => !conflict.reviewable)
    )
      return;
    confirm.show({
      title: conflicts.every(item => item.recovery)
        ? SYNC_CONFLICTS_STRINGS.discardRemainingTitle
        : SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmTitle,
      message: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmMessage(conflicts.length),
      confirmText: conflicts.every(item => item.recovery)
        ? SYNC_CONFLICTS_STRINGS.discardRemaining
        : SYNC_CONFLICTS_STRINGS.discardMyConflicts,
      destructive: true,
      onConfirm: () => {
        setBusyConflictId(null);
        setBusyAction('discard_all');
        setError(null);
        setNotice(null);

        void workplaceConflictResolutionService
          .discardMyConflicts(workplaceId, allScope)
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
  }, [busyAction, conflicts, workplaceId, allScope]);

  const onRepairFailedAction = useCallback(
    (actionId: string, index: number) => {
      if (busyAction !== null) return;
      const target = failedActions.find(action => action.actionId === actionId)?.repairTargets[
        index
      ];
      if (!target) return;
      switch (target.entityType) {
        case 'journal':
          AppNavigation.toJournalEntry({ journalId: target.entityId, workplaceId });
          break;
        case 'person':
          AppNavigation.toPersonEdit(target.entityId, workplaceId);
          break;
        case 'planned_payment':
          AppNavigation.toPlannedPaymentForm(target.entityId, undefined, workplaceId);
          break;
      }
    },
    [busyAction, failedActions, workplaceId],
  );

  const onOpenCloudAccount = useCallback(() => {
    AppNavigation.toCloudAccount();
  }, []);

  return {
    recoveryState: conflicts.some(item => item.recovery)
      ? 'review'
      : reviewSpace !== workplaceId || conflicts.length || failedActions.length || loading || error
        ? undefined
        : status?.health === 'paused'
          ? 'paused'
          : !busyAction && !unappliedCount && status?.health === 'synced'
            ? 'complete'
            : 'pending',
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
    onOpenCloudAccount,
    onRepairFailedAction,
  };
}
