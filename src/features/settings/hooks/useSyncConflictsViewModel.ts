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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  const scope = useMemo(() => ({ workplaceId }), [workplaceId]);
  const isActiveRef = useRef<() => boolean>(() => false);
  const [loadedScope, setLoadedScope] = useState<typeof scope | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isWorkplaceSynced, setIsWorkplaceSynced] = useState(false);
  const [conflicts, setConflicts] = useState<PresentedSyncConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<SyncConflictsNotice | null>(null);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<SyncConflictBusyAction>(null);

  useEffect(() => {
    let active = true;
    let initial = true;
    isActiveRef.current = () => active;
    const subscription = workplaceConflictResolutionService
      .observeIsWorkplaceSynced(workplaceId)
      .subscribe({
        next: synced => {
          if (!active) return;
          if (initial) {
            initial = false;
            setNotice(null);
            setBusyConflictId(null);
            setBusyAction(null);
            setError(null);
          }
          setIsWorkplaceSynced(synced);
        },
        error: () => {
          if (active) setError(SYNC_CONFLICTS_STRINGS.loadError);
        },
      });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [workplaceId]);

  useEffect(() => {
    let active = true;
    let requestVersion = 0;
    const refresh = () => {
      const version = ++requestVersion;
      void workplaceConflictResolutionService
        .listOpenConflicts(workplaceId)
        .then(rows => {
          if (!active || version !== requestVersion) return;
          setConflicts(presentSyncConflicts(rows));
          setLoadedScope(scope);
          setError(null);
        })
        .catch(cause => {
          if (!active || version !== requestVersion) return;
          setLoadedScope(scope);
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.loadError));
        })
        .finally(() => {
          if (active && version === requestVersion) setLoading(false);
        });
    };
    const countSub = workplaceConflictResolutionService
      .observeOpenConflictCount(workplaceId)
      .subscribe({ next: refresh, error: refresh });
    return () => {
      active = false;
      countSub.unsubscribe();
    };
  }, [workplaceId, refreshVersion, scope]);

  const retry = useCallback(() => {
    setLoading(true);
    setError(null);
    setRefreshVersion(version => version + 1);
  }, []);

  const resolveConflict = useCallback(
    (conflictId: string, choice: ConflictResolutionChoice) => {
      if (busyConflictId !== null) return;
      const isActive = isActiveRef.current;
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
          if (!isActive()) return;
          const invalidatedCount = result.invalidatedActions.length;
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
          if (!isActive()) return;
          setError(formatConflictError(cause, SYNC_CONFLICTS_STRINGS.resolveError));
        })
        .finally(() => {
          if (isActive()) {
            setBusyConflictId(null);
            setBusyAction(null);
          }
        });
    },
    [busyConflictId, workplaceId],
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
    openConflictCount: loadedScope === scope ? conflicts.length : 0,
    conflicts: loadedScope === scope ? conflicts : [],
    loading: loadedScope !== scope || loading,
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
