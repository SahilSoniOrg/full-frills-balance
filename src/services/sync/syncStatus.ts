import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import { isSupabaseConfigured } from '@/src/services/sync/supabaseClient';
import { workplaceSyncWorker } from '@/src/services/sync/WorkplaceSyncWorker';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  summarizeWorkplaceOutbox,
  syncOutboxRepository,
} from '@/src/data/repositories/SyncOutboxRepository';
import type { SyncMode, SyncPausedReason } from '@/src/domain/sync/outboxState';
import type { WorkplaceId } from '@/src/types/ids';
import { workplaceService } from '@/src/services/WorkplaceService';
import { combineLatest } from 'rxjs';

const observeAllWorkplaceSyncStates = () => workplaceSyncStateRepository.observeAllStates();
const observeAllOpenSyncConflicts = () => syncConflictRepository.observeAllOpenConflicts();
const observeAllUnappliedSyncActions = () => syncOutboxRepository.observeAllUnappliedActions();

export type WorkplaceSyncHealth =
  | 'local_only'
  | 'synced'
  | 'pending'
  | 'never_synced'
  | 'validation_failed'
  | 'syncing'
  | 'paused'
  | 'auth_required'
  | 'installation_revoked'
  | 'conflicted'
  | 'error'
  | 'deletion_pending'
  | 'cloud_expired'
  | 'owner_unknown';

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
  recoveryCount?: number;
  failedValidationCount: number;
  totalIssueCount: number;
  pendingEditCount: number;
  blockedByConflictCount: number;
  isSyncing: boolean;
  health: WorkplaceSyncHealth;
}

export interface GlobalSyncStatus {
  configured: boolean;
  observation: 'loading' | 'ready' | 'error';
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
  cloudAccountUserId?: string | null;
  hasPendingPublish?: boolean;
}): WorkplaceSyncHealth {
  if (input.syncPausedReason === 'cloud_expired') return 'cloud_expired';
  if (input.syncPausedReason === 'deletion_pending') return 'deletion_pending';
  if (input.syncPausedReason === 'installation_revoked') return 'installation_revoked';
  if (input.syncPausedReason === 'auth_required') return 'auth_required';
  if ((input.isSynced || input.hasPendingPublish) && input.cloudAccountUserId === null)
    return 'owner_unknown';
  if (input.openConflictCount > 0) return 'conflicted';
  if (input.failedValidationCount > 0) return 'validation_failed';
  if (input.lastSyncError) return 'error';
  if (!input.isSynced) return input.pendingEditCount > 0 ? 'pending' : 'local_only';
  if (input.syncMode === 'off') return 'paused';
  if (input.isSyncing) return 'syncing';
  if (input.pendingEditCount > 0) return 'pending';
  if (input.lastSyncedAt === null) return 'never_synced';
  return 'synced';
}

export function syncHealthLabel(health: WorkplaceSyncHealth): string {
  const copy = CLOUD_ACCOUNT_STRINGS;
  switch (health) {
    case 'local_only':
      return copy.localOnlyBadge;
    case 'synced':
      return copy.synced;
    case 'syncing':
      return copy.syncingBadge;
    case 'pending':
      return copy.syncPendingStatus;
    case 'never_synced':
      return copy.neverSyncedLabel;
    case 'paused':
      return copy.syncOffStatusLabel;
    case 'auth_required':
      return copy.authRequiredToSync;
    case 'installation_revoked':
      return copy.installationRevokedStatus;
    case 'conflicted':
      return copy.syncConflictsStatus;
    case 'validation_failed':
      return copy.syncValidationStatus;
    case 'error':
      return copy.syncErrorStatus;
    case 'deletion_pending':
      return copy.deletionPendingStatusLabel;
    case 'cloud_expired':
      return copy.cloudExpiredStatusLabel;
    case 'owner_unknown':
      return syncProjectionCopy().ownerUnknown;
  }
}

interface RawSyncSnapshot {
  workplaces: Awaited<
    ReturnType<typeof workplaceService.observeAllWorkplaces> extends import('rxjs').Observable<
      infer T
    >
      ? T
      : never
  >;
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

const EMPTY_RAW: RawSyncSnapshot = { workplaces: [], states: [], conflicts: [], actions: [] };

// A single subscription owns the observation for every status consumer.
const listeners = new Set<() => void>();
let raw = EMPTY_RAW;
let observation: GlobalSyncStatus['observation'] = 'loading';
let subscription: { unsubscribe(): void } | null = null;
let unsubscribeWorker: (() => void) | null = null;
let generation = 0;
let snapshot: GlobalSyncStatus;

function projectSyncStatus(): GlobalSyncStatus {
  const configured = isSupabaseConfigured();
  const syncingIds = workplaceSyncWorker.getSyncingWorkplaceIds();
  const byWorkplace = new Map<WorkplaceId, WorkplaceSyncStatusSummary>();

  const conflictsByWorkplace = new Map<WorkplaceId, number>();
  const recoveryCounts = new Map<WorkplaceId, number>();
  const returningActions = new Set(
    raw.actions
      .filter(action => action.lastErrorCode === 'returning_device')
      .map(action => action.actionId),
  );
  for (const conflict of raw.conflicts) {
    if (conflict.conflictReason === 'returning_device' || returningActions.has(conflict.actionId)) {
      recoveryCounts.set(conflict.workplaceId, (recoveryCounts.get(conflict.workplaceId) ?? 0) + 1);
    }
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
    ...raw.workplaces.map(w => w.id),
    ...raw.states.map(s => s.workplaceId),
    ...conflictsByWorkplace.keys(),
    ...actionsByWorkplace.keys(),
    ...syncingIds,
  ]);
  const stateById = new Map(raw.states.map(s => [s.workplaceId, s]));

  let totalIssueCount = 0;
  let totalPendingEditCount = 0;
  let hasAuthRequired = false;
  let hasAnyError = observation === 'error';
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
      cloudAccountUserId: state?.cloudAccountUserId ?? null,
      hasPendingPublish: state?.hasPendingPublish ?? false,
    });

    totalIssueCount += totalIssues;
    totalPendingEditCount += outbox.pendingCount;
    if (health === 'auth_required') hasAuthRequired = true;
    if (
      health === 'error' ||
      health === 'installation_revoked' ||
      health === 'validation_failed' ||
      health === 'owner_unknown'
    )
      hasAnyError = true;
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
      recoveryCount: recoveryCounts.get(workplaceId) ?? 0,
      totalIssueCount: totalIssues,
      pendingEditCount: outbox.pendingCount,
      blockedByConflictCount: outbox.blockedByConflictCount,
      isSyncing,
      health,
    });
  }

  return {
    configured,
    observation,
    byWorkplace,
    totalIssueCount,
    totalPendingEditCount,
    hasAuthRequired,
    hasAnyError,
    isAnySyncing,
  };
}

function publish() {
  snapshot = projectSyncStatus();
  listeners.forEach(listener => listener());
}

function startObservation() {
  const current = ++generation;
  subscription?.unsubscribe();
  observation = 'loading';
  raw = EMPTY_RAW;
  publish();
  try {
    subscription = combineLatest([
      workplaceService.observeAllWorkplaces(),
      observeAllWorkplaceSyncStates(),
      observeAllOpenSyncConflicts(),
      observeAllUnappliedSyncActions(),
    ]).subscribe({
      next: ([workplaces, states, conflicts, actions]) => {
        if (current !== generation) return;
        raw = { workplaces, states, conflicts, actions };
        observation = 'ready';
        publish();
      },
      error: () => {
        if (current !== generation) return;
        observation = 'error';
        raw = EMPTY_RAW;
        publish();
      },
    });
  } catch {
    if (current === generation) {
      observation = 'error';
      raw = EMPTY_RAW;
      publish();
    }
  }
}

export function retrySyncStatusObservation(): void {
  if (listeners.size) startObservation();
}

export function subscribeGlobalSyncStatus(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    unsubscribeWorker = workplaceSyncWorker.subscribeSyncingState(publish);
    startObservation();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      generation++;
      subscription?.unsubscribe();
      subscription = null;
      unsubscribeWorker?.();
      unsubscribeWorker = null;
      raw = EMPTY_RAW;
      observation = 'loading';
      snapshot = projectSyncStatus();
    }
  };
}

export function getGlobalSyncStatus(): GlobalSyncStatus {
  if (!snapshot) snapshot = projectSyncStatus();
  return snapshot;
}
