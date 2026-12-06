import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm } from '@/src/services/feedback/alerts';
import {
  SyncConflictAlreadyResolvedError,
  SyncConflictInvariantError,
  SyncConflictNotFoundError,
  workplaceConflictResolutionService,
} from '@/src/services/sync';
import {
  presentSyncConflicts,
  type PresentedSyncConflict,
} from '@/src/features/settings/utils/syncConflictPresentation';
import type { WorkplaceId } from '@/src/types/ids';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { catchError, combineLatest, from, map, of, switchMap } from 'rxjs';

interface SyncConflictsNotice {
  tone: 'info' | 'warning' | 'error';
  message: string;
}

type SyncConflictBusyAction = 'keep_cloud' | 'keep_mine' | 'discard_all' | null;
type ConflictResolutionChoice = 'cloud' | 'mine';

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
  retry: () => void;
  onKeepCloud: (conflictId: string) => void;
  onKeepMine: (conflictId: string) => void;
  onDiscardMyConflicts: () => void;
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
  const scope = useMemo(() => ({ workplaceId }), [workplaceId]);
  const isActiveRef = useRef<() => boolean>(() => false);
  const [loadedScope, setLoadedScope] = useState<typeof scope | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [conflicts, setConflicts] = useState<PresentedSyncConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{
    workplaceId: typeof workplaceId;
    message: string;
  } | null>(null);
  const [noticeState, setNoticeState] = useState<{
    workplaceId: typeof workplaceId;
    notice: SyncConflictsNotice;
  } | null>(null);
  const [busyState, setBusyState] = useState<{
    workplaceId: WorkplaceId;
    conflictId: string | null;
    action: Exclude<SyncConflictBusyAction, null>;
  } | null>(null);
  const error = errorState?.workplaceId === workplaceId ? errorState.message : null;
  const notice = noticeState?.workplaceId === workplaceId ? noticeState.notice : null;
  const busyConflictId = busyState?.workplaceId === workplaceId ? busyState.conflictId : null;
  const busyAction = busyState?.workplaceId === workplaceId ? busyState.action : null;
  const visibleConflicts = loadedScope === scope ? conflicts : [];

  useEffect(() => {
    let active = true;
    isActiveRef.current = () => active;
    return () => {
      active = false;
    };
  }, [workplaceId]);

  useEffect(() => {
    let active = true;
    // One load owns both signals. Publishing them together avoids a frame where
    // loading is finished and the default "not synced" state looks real.
    const subscription = combineLatest([
      workplaceConflictResolutionService.observeIsWorkplaceSynced(workplaceId),
      workplaceConflictResolutionService.observeOpenConflictCount(workplaceId),
    ])
      .pipe(
        switchMap(([synced]) =>
          from(workplaceConflictResolutionService.listOpenConflicts(workplaceId)).pipe(
            map(rows => ({
              synced,
              conflicts: presentSyncConflicts(rows),
              error: null as string | null,
            })),
            catchError(cause =>
              of({
                synced,
                conflicts: [] as PresentedSyncConflict[],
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
          setLoadedScope(scope);
          setErrorState(result.error ? { workplaceId, message: result.error } : null);
          setLoading(false);
        },
        error: () => {
          if (!active) return;
          setLoadedScope(scope);
          setErrorState({ workplaceId, message: SYNC_CONFLICTS_STRINGS.loadError });
          setLoading(false);
        },
      });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [workplaceId, refreshVersion, scope]);

  const retry = useCallback(() => {
    setLoading(true);
    setErrorState(null);
    setRefreshVersion(version => version + 1);
  }, []);

  const resolveConflict = useCallback(
    (conflictId: string, choice: ConflictResolutionChoice) => {
      if (busyAction !== null) return;
      const isActive = isActiveRef.current;
      const action: Exclude<SyncConflictBusyAction, null> =
        choice === 'cloud' ? 'keep_cloud' : 'keep_mine';
      setBusyState({ workplaceId, conflictId, action });
      setErrorState(null);
      setNoticeState(null);

      const request =
        choice === 'cloud'
          ? workplaceConflictResolutionService.keepCloud(workplaceId, conflictId)
          : workplaceConflictResolutionService.keepMine(workplaceId, conflictId, {
              syncImmediately: true,
            });

      void request
        .then(async result => {
          if (!isActive()) return;
          const invalidatedCount = result.invalidatedActions.length;
          if (choice === 'cloud') {
            setNoticeState({
              workplaceId,
              notice: {
                tone: invalidatedCount > 0 ? 'warning' : 'info',
                message: SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
              },
            });
          } else if ('outcome' in result) {
            setNoticeState({
              workplaceId,
              notice: noticeForMineOutcome(result.outcome, invalidatedCount),
            });
          }
          setRefreshVersion(version => version + 1);
        })
        .catch(cause => {
          if (!isActive()) return;
          setErrorState({
            workplaceId,
            message: formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError),
          });
        })
        .finally(() => {
          if (isActive()) setBusyState(null);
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
    if (busyAction !== null || visibleConflicts.length === 0) return;
    const isActive = isActiveRef.current;
    confirm.show({
      title: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmTitle,
      message: SYNC_CONFLICTS_STRINGS.discardMyConflictsConfirmMessage(visibleConflicts.length),
      confirmText: SYNC_CONFLICTS_STRINGS.discardMyConflicts,
      destructive: true,
      onConfirm: () => {
        if (!isActive()) return;
        setBusyState({ workplaceId, conflictId: null, action: 'discard_all' });
        setErrorState(null);
        setNoticeState(null);

        void workplaceConflictResolutionService
          .discardMyConflicts(workplaceId)
          .then(res => {
            if (!isActive()) return;
            setNoticeState({
              workplaceId,
              notice: {
                tone: res.invalidatedActions.length > 0 ? 'warning' : 'info',
                message: SYNC_CONFLICTS_STRINGS.discardMyConflictsSuccess(
                  res.discardedConflictIds.length,
                ),
              },
            });
            setRefreshVersion(version => version + 1);
          })
          .catch(cause => {
            if (!isActive()) return;
            setErrorState({
              workplaceId,
              message: formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError),
            });
          })
          .finally(() => {
            if (isActive()) setBusyState(null);
          });
      },
    });
  }, [busyAction, visibleConflicts.length, workplaceId]);

  const onOpenCloudAccount = useCallback(() => {
    AppNavigation.toCloudAccount();
  }, []);

  return {
    workplaceName: activeWorkplace.name,
    isWorkplaceSynced: loadedScope === scope ? isWorkplaceSynced : false,
    openConflictCount: visibleConflicts.length,
    conflicts: visibleConflicts,
    loading: loadedScope !== scope || loading,
    error,
    notice,
    busyConflictId,
    busyAction,
    retry,
    onKeepCloud,
    onKeepMine,
    onDiscardMyConflicts,
    onOpenCloudAccount,
  };
}
