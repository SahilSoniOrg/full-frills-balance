import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { AppNavigation } from '@/src/navigation/AppNavigation';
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
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface SyncConflictsNotice {
  tone: 'info' | 'warning' | 'error';
  message: string;
}

type SyncConflictBusyAction = 'keep_cloud' | 'keep_mine' | null;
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

  const resolveConflict = useCallback(
    (conflictId: string, choice: ConflictResolutionChoice) => {
      if (busyConflictId !== null) return;
      const busy: SyncConflictBusyAction = choice === 'cloud' ? 'keep_cloud' : 'keep_mine';
      setBusyConflictId(conflictId);
      setBusyAction(busy);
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
          if (!mountedRef.current) return;
          const invalidatedCount = result.invalidatedActions.length;
          if (choice === 'cloud') {
            setNotice({
              tone: invalidatedCount > 0 ? 'warning' : 'info',
              message: SYNC_CONFLICTS_STRINGS.keepCloudSuccess,
            });
          } else if ('outcome' in result) {
            setNotice(noticeForMineOutcome(result.outcome, invalidatedCount));
          }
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
    [busyConflictId, loadConflicts, workplaceId],
  );

  const onKeepCloud = useCallback(
    (conflictId: string) => resolveConflict(conflictId, 'cloud'),
    [resolveConflict],
  );

  const onKeepMine = useCallback(
    (conflictId: string) => resolveConflict(conflictId, 'mine'),
    [resolveConflict],
  );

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
    retry,
    onKeepCloud,
    onKeepMine,
    onOpenCloudAccount,
  };
}