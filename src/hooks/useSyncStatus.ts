import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import {
  isSupabaseConfigured,
  observeAllOpenSyncConflicts,
  observeAllUnappliedSyncActions,
  observeAllWorkplaceSyncStates,
  summarizeWorkplaceOutbox,
  workplaceSyncWorker,
  type SyncMode,
  type SyncPausedReason,
} from '@/src/services/sync';
import type { WorkplaceId } from '@/src/types/ids';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { catchError, combineLatest, of } from 'rxjs';

export type WorkplaceSyncHealth =
  | 'local_only'
  | 'synced'
  | 'pending'
  | 'never_synced'
  | 'validation_failed'
  | 'syncing'
  | 'paused'
  | 'auth_required'
  | 'conflicted'
  | 'error'
  | 'deletion_pending'
  | 'cloud_expired';

export interface WorkplaceSyncStatusSummary {
  workplaceId: WorkplaceId;
  isSynced: boolean;
  cloudWorkplaceId: string | null;
  syncMode: SyncMode;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  openConflictCount: number;
  failedValidationCount: number;
  totalIssueCount: number;
  pendingEditCount: number;
  blockedByConflictCount: number;
  isSyncing: boolean;
  health: WorkplaceSyncHealth;
}

export interface GlobalSyncStatus {
  configured: boolean;
  byWorkplace: ReadonlyMap<WorkplaceId, WorkplaceSyncStatusSummary>;
  totalIssueCount: number;
  totalPendingEditCount: number;
  hasAuthRequired: boolean;
  hasAnyError: boolean;
  isAnySyncing: boolean;
}

export function computeSyncHealth(input: {
  isSynced: boolean;
  syncMode: SyncMode;
  syncPausedReason: SyncPausedReason;
  lastSyncError: string | null;
  openConflictCount: number;
  failedValidationCount: number;
  pendingEditCount: number;
  lastSyncedAt: number | null;
  isSyncing: boolean;
}): WorkplaceSyncHealth {
  if (input.syncPausedReason === 'cloud_expired') return 'cloud_expired';
  if (!input.isSynced) return 'local_only';
  if (input.syncPausedReason === 'deletion_pending') return 'deletion_pending';
  if (input.syncPausedReason === 'auth_required') return 'auth_required';
  if (input.openConflictCount > 0) return 'conflicted';
  if (input.failedValidationCount > 0) return 'validation_failed';
  if (input.lastSyncError) return 'error';
  if (input.syncMode === 'off') return 'paused';
  if (input.isSyncing) return 'syncing';
  if (input.pendingEditCount > 0) return 'pending';
  if (input.lastSyncedAt === null) return 'never_synced';
  return 'synced';
}

export function syncHealthLabel(health: WorkplaceSyncHealth): string {
  const copy = CLOUD_ACCOUNT_STRINGS;
  switch (health) {
    case 'local_only': return copy.localOnlyBadge;
    case 'synced': return copy.synced;
    case 'syncing': return copy.syncingBadge;
    case 'pending': return copy.syncPendingStatus;
    case 'never_synced': return copy.neverSyncedLabel;
    case 'paused': return copy.syncOffStatusLabel;
    case 'auth_required': return copy.authRequiredToSync;
    case 'conflicted': return copy.syncConflictsStatus;
    case 'validation_failed': return copy.syncValidationStatus;
    case 'error': return copy.syncErrorStatus;
    case 'deletion_pending': return copy.deletionPendingStatusLabel;
    case 'cloud_expired': return copy.cloudExpiredStatusLabel;
  }
}

interface RawSyncSnapshot {
  states: Awaited<
    ReturnType<typeof observeAllWorkplaceSyncStates> extends import('rxjs').Observable<infer T>
      ? T
      : never
  >;
  conflicts: Awaited<
    ReturnType<typeof observeAllOpenSyncConflicts> extends import('rxjs').Observable<infer T>
      ? T
      : never
  >;
  actions: Awaited<
    ReturnType<typeof observeAllUnappliedSyncActions> extends import('rxjs').Observable<infer T>
      ? T
      : never
  >;
}

const EMPTY_RAW: RawSyncSnapshot = { states: [], conflicts: [], actions: [] };

export function useGlobalSyncStatus(): GlobalSyncStatus {
  const configured = isSupabaseConfigured();
  const [raw, setRaw] = useState<RawSyncSnapshot>(EMPTY_RAW);
  const syncingIds = useSyncExternalStore(
    listener => workplaceSyncWorker.subscribeSyncingState(listener),
    () => workplaceSyncWorker.getSyncingWorkplaceIds(),
    () => workplaceSyncWorker.getSyncingWorkplaceIds(),
  );

  useEffect(() => {
    if (!configured) return;
    let active = true;
    const sub = combineLatest([
      observeAllWorkplaceSyncStates().pipe(catchError(() => of([]))),
      observeAllOpenSyncConflicts().pipe(catchError(() => of([]))),
      observeAllUnappliedSyncActions().pipe(catchError(() => of([]))),
    ]).subscribe(([states, conflicts, actions]) => {
      if (!active) return;
      setRaw({ states, conflicts, actions });
    });
    return () => {
      active = false;
      sub.unsubscribe();
    };
  }, [configured]);

  return useMemo(() => {
    const byWorkplace = new Map<WorkplaceId, WorkplaceSyncStatusSummary>();
    if (!configured) {
      return {
        configured: false,
        byWorkplace,
        totalIssueCount: 0,
        totalPendingEditCount: 0,
        hasAuthRequired: false,
        hasAnyError: false,
        isAnySyncing: false,
      };
    }

    const conflictsByWorkplace = new Map<WorkplaceId, number>();
    for (const conflict of raw.conflicts) {
      conflictsByWorkplace.set(
        conflict.workplaceId,
        (conflictsByWorkplace.get(conflict.workplaceId) ?? 0) + 1,
      );
    }

    const actionsByWorkplace = new Map<WorkplaceId, typeof raw.actions>();
    for (const action of raw.actions) {
      const list = actionsByWorkplace.get(action.workplaceId) ?? [];
      list.push(action);
      actionsByWorkplace.set(action.workplaceId, list);
    }

    const allIds = new Set<WorkplaceId>([
      ...raw.states.map(s => s.workplaceId),
      ...conflictsByWorkplace.keys(),
      ...actionsByWorkplace.keys(),
      ...syncingIds,
    ]);
    const stateById = new Map(raw.states.map(s => [s.workplaceId, s]));

    let totalIssueCount = 0;
    let totalPendingEditCount = 0;
    let hasAuthRequired = false;
    let hasAnyError = false;
    let isAnySyncing = false;

    for (const workplaceId of allIds) {
      const state = stateById.get(workplaceId);
      const isSynced = Boolean(state?.cloudWorkplaceId);
      const syncMode: SyncMode = isSynced && state ? state.syncMode : 'off';
      const syncPausedReason: SyncPausedReason = state?.syncPausedReason ?? null;
      const lastSyncError = state?.lastSyncError ?? null;
      const openConflictCount = conflictsByWorkplace.get(workplaceId) ?? 0;
      const outbox = summarizeWorkplaceOutbox(actionsByWorkplace.get(workplaceId) ?? []);
      const totalIssues = openConflictCount + outbox.failedValidationCount;
      const isSyncing = syncingIds.has(workplaceId);
      const health = computeSyncHealth({
        isSynced,
        syncMode,
        syncPausedReason,
        lastSyncError,
        openConflictCount,
        failedValidationCount: outbox.failedValidationCount,
        pendingEditCount: outbox.pendingCount,
        lastSyncedAt: state?.lastSyncedAt ?? null,
        isSyncing,
      });

      totalIssueCount += totalIssues;
      totalPendingEditCount += outbox.pendingCount;
      if (health === 'auth_required') hasAuthRequired = true;
      if (health === 'error' || health === 'validation_failed') hasAnyError = true;
      if (isSyncing) isAnySyncing = true;

      byWorkplace.set(workplaceId, {
        workplaceId,
        isSynced,
        cloudWorkplaceId: state?.cloudWorkplaceId ?? null,
        syncMode,
        syncPausedReason,
        cloudDeletionExpiresAt: state?.cloudDeletionExpiresAt ?? null,
        lastSyncedAt: state?.lastSyncedAt ?? null,
        lastSyncError,
        openConflictCount,
        failedValidationCount: outbox.failedValidationCount,
        totalIssueCount: totalIssues,
        pendingEditCount: outbox.pendingCount,
        blockedByConflictCount: outbox.blockedByConflictCount,
        isSyncing,
        health,
      });
    }

    return {
      configured: true,
      byWorkplace,
      totalIssueCount,
      totalPendingEditCount,
      hasAuthRequired,
      hasAnyError,
      isAnySyncing,
    };
  }, [configured, raw, syncingIds]);
}

export function useWorkplaceSyncStatus(
  workplaceId: WorkplaceId | undefined,
): WorkplaceSyncStatusSummary | null {
  const global = useGlobalSyncStatus();
  if (!workplaceId || !global.configured) return null;
  return (
    global.byWorkplace.get(workplaceId) ?? {
      workplaceId,
      isSynced: false,
      cloudWorkplaceId: null,
      syncMode: 'off',
      syncPausedReason: null,
      cloudDeletionExpiresAt: null,
      lastSyncedAt: null,
      lastSyncError: null,
      openConflictCount: 0,
      failedValidationCount: 0,
      totalIssueCount: 0,
      pendingEditCount: 0,
      blockedByConflictCount: 0,
      isSyncing: false,
      health: 'local_only',
    }
  );
}
