import { requestInstallationCheck } from './installationChecks';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { logger } from '@/src/services/observability/logger';
import type { WorkplaceId } from '@/src/types/ids';
import type { SyncMode } from '@/src/domain/sync/outboxState';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseClient';
import { getAccountTransitionSnapshot, subscribeAccountTransition } from './accountTransitionLock';
import {
  computeRetryBackoffMs,
  emptyIncrementalSyncRunResult,
  workplaceIncrementalSyncService,
  WorkplaceIncrementalSyncService,
  type IncrementalSyncOptions,
  type IncrementalSyncRunResult,
} from './WorkplaceIncrementalSyncService';
import { runAfterInteractions } from '@/src/utils/scheduler';

const REALTIME_HINT_DEBOUNCE_MS = 250;

/**
 * Coordinates automatic incremental sync triggers for enrolled Workplaces:
 * - App startup catch-up
 * - App foreground catch-up
 * - Auth state changes (auto-resume on sign-in / token refresh, pause on sign-out)
 * - Network / Realtime reconnect catch-up
 * - Supabase Realtime wake-up hints (never applies Realtime payload directly; always pulls by cursor)
 * - Explicit "Sync now" user trigger
 */
export class WorkplaceSyncWorker {
  private readonly syncService: WorkplaceIncrementalSyncService;
  private running = false;
  private stopping = false;
  private appState: AppStateStatus = AppState.currentState;
  private appStateSub: { remove: () => void } | null = null;
  private authSub: { unsubscribe: () => void } | null = null;
  private outboxCleanup: (() => void) | null = null;
  private transitionCleanup: (() => void) | null = null;
  private syncLinkCleanup: (() => void) | null = null;
  private onlineCleanup: (() => void) | null = null;
  private readonly channelsByWorkplace = new Map<WorkplaceId, RealtimeChannel>();
  private readonly hintTimersByWorkplace = new Map<WorkplaceId, ReturnType<typeof setTimeout>>();
  private readonly retryTimersByWorkplace = new Map<WorkplaceId, ReturnType<typeof setTimeout>>();
  private readonly retryAttemptByWorkplace = new Map<WorkplaceId, number>();
  private readonly activeCatchUps = new Set<Promise<unknown>>();
  private readonly pendingRetryLookups = new Set<Promise<void>>();
  private readonly syncingWorkplaces = new Set<WorkplaceId>();
  private readonly syncingListeners = new Set<() => void>();
  private syncingSnapshot: ReadonlySet<WorkplaceId> = new Set();
  private cancelStartupCatchUp: (() => void) | null = null;

  constructor(
    private readonly providedClient?: SupabaseClient,
    providedSyncService?: WorkplaceIncrementalSyncService,
  ) {
    this.syncService =
      providedSyncService ??
      (providedClient
        ? new WorkplaceIncrementalSyncService(providedClient)
        : workplaceIncrementalSyncService);
  }

  private get client(): SupabaseClient | null {
    if (this.providedClient) return this.providedClient;
    if (!isSupabaseConfigured()) return null;
    return getSupabaseClient();
  }

  subscribeSyncingState(listener: () => void): () => void {
    this.syncingListeners.add(listener);
    return () => {
      this.syncingListeners.delete(listener);
    };
  }

  getSyncingWorkplaceIds(): ReadonlySet<WorkplaceId> {
    return this.syncingSnapshot;
  }

  private setWorkplaceSyncing(workplaceId: WorkplaceId, syncing: boolean): void {
    const has = this.syncingWorkplaces.has(workplaceId);
    if (syncing === has) return;
    if (syncing) this.syncingWorkplaces.add(workplaceId);
    else this.syncingWorkplaces.delete(workplaceId);
    this.syncingSnapshot = new Set(this.syncingWorkplaces);
    for (const listener of this.syncingListeners) listener();
  }

  /** Starts startup, foreground, auth, reconnect, and Realtime hint listeners. Returns a stop callback. */
  start(): () => void {
    if (this.running) return () => this.stop();
    this.stopping = false;
    this.running = true;
    this.transitionCleanup = subscribeAccountTransition(() => {
      for (const id of [...this.channelsByWorkplace.keys()]) this.pauseWorkplace(id);
      if (!getAccountTransitionSnapshot().pending && this.appState === 'active')
        void this.catchUpAll('reconnect');
    });
    this.outboxCleanup = syncOutboxRepository.subscribeToCommittedEnqueues(workplaceId => {
      if (this.appState === 'active') this.handleRealtimeHint(workplaceId);
    });
    this.syncLinkCleanup = workplaceSyncStateRepository.subscribeToCommittedCloudLinks(
      workplaceId => {
        if (this.appState === 'active') this.handleRealtimeHint(workplaceId);
      },
    );

    // 1. Startup catch-up after first paint; listeners register immediately.
    this.cancelStartupCatchUp?.();
    this.cancelStartupCatchUp = runAfterInteractions(() => {
      if (this.running && !this.stopping) void this.catchUpAll('startup');
    });

    // 2. App foreground catch-up
    this.appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prev = this.appState;
      this.appState = nextState;
      if ((prev === 'inactive' || prev === 'background') && nextState === 'active') {
        void this.catchUpAll('foreground');
      }
    });

    // 3. Auth state changes: catch up on sign-in / refresh, pause channels on sign-out
    const client = this.client;
    if (client?.auth?.onAuthStateChange) {
      const { data } = client.auth.onAuthStateChange(event => {
        if (!this.running || this.stopping) return;
        if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
          for (const id of [...this.channelsByWorkplace.keys()]) this.pauseWorkplace(id);
          void this.catchUpAll('reconnect');
        } else if (event === 'SIGNED_OUT') {
          for (const workplaceId of [...this.channelsByWorkplace.keys()]) {
            this.pauseWorkplace(workplaceId);
          }
        }
      });
      this.authSub = data.subscription;
    }

    // 4. Reconnect catch-up on web (and Realtime channel SUBSCRIBED reconnect on all platforms)
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.addEventListener) {
      const onOnline = () => {
        void this.catchUpAll('reconnect');
      };
      window.addEventListener('online', onOnline);
      this.onlineCleanup = () => window.removeEventListener('online', onOnline);
    }

    return () => {
      void this.stop();
    };
  }

  /** Tears down listeners and waits for in-flight sync passes to finish. */
  async stop(): Promise<void> {
    this.stopping = true;
    this.cancelStartupCatchUp?.();
    this.cancelStartupCatchUp = null;
    try {
      if (this.running) {
        this.running = false;
        this.transitionCleanup?.();
        this.transitionCleanup = null;
        this.outboxCleanup?.();
        this.outboxCleanup = null;
        this.syncLinkCleanup?.();
        this.syncLinkCleanup = null;
        this.appStateSub?.remove();
        this.appStateSub = null;
        this.authSub?.unsubscribe();
        this.authSub = null;
        this.onlineCleanup?.();
        this.onlineCleanup = null;
        for (const timer of this.hintTimersByWorkplace.values()) {
          clearTimeout(timer);
        }
        this.hintTimersByWorkplace.clear();
        for (const timer of this.retryTimersByWorkplace.values()) {
          clearTimeout(timer);
        }
        this.retryTimersByWorkplace.clear();
        this.retryAttemptByWorkplace.clear();
        const client = this.client;
        for (const channel of this.channelsByWorkplace.values()) {
          try {
            if (client) void client.removeChannel(channel);
            else void channel.unsubscribe();
          } catch {
            // Ignore teardown errors
          }
        }
        this.channelsByWorkplace.clear();
      }
      await Promise.allSettled([...this.activeCatchUps, ...this.pendingRetryLookups]);
      await this.syncService.waitForIdle?.();
    } finally {
      this.stopping = false;
    }
  }

  /** Triggered when a Realtime wake-up hint arrives; debounced and always pulls via cursor. */
  handleRealtimeHint(workplaceId: WorkplaceId, options: IncrementalSyncOptions = {}): void {
    const existing = this.hintTimersByWorkplace.get(workplaceId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.hintTimersByWorkplace.delete(workplaceId);
      if (!this.running) return;
      void workplaceSyncStateRepository
        .findState(workplaceId)
        .then(state => this.runAutomatic(workplaceId, state, options))
        .catch(error => {
          logger.warn('[WorkplaceSyncWorker] Realtime-triggered catch-up failed', {
            workplaceId,
            error,
          });
        });
    }, REALTIME_HINT_DEBOUNCE_MS);
    this.hintTimersByWorkplace.set(workplaceId, timer);
  }

  /** Cancels pending Realtime hint timers and unsubscribes the Realtime channel for one Workplace. */
  pauseWorkplace(workplaceId: WorkplaceId): void {
    const timer = this.hintTimersByWorkplace.get(workplaceId);
    if (timer) {
      clearTimeout(timer);
      this.hintTimersByWorkplace.delete(workplaceId);
    }
    const retryTimer = this.retryTimersByWorkplace.get(workplaceId);
    if (retryTimer) {
      clearTimeout(retryTimer);
      this.retryTimersByWorkplace.delete(workplaceId);
    }
    this.retryAttemptByWorkplace.delete(workplaceId);
    const channel = this.channelsByWorkplace.get(workplaceId);
    if (channel) {
      this.channelsByWorkplace.delete(workplaceId);
      const client = this.client;
      try {
        if (client) void client.removeChannel(channel);
        else void channel.unsubscribe();
      } catch {
        // Ignore teardown errors
      }
    }
  }

  private canSubscribeRealtime(
    state: {
      cloudWorkplaceId?: string | null;
      syncMode: SyncMode;
      syncPausedReason: string | null;
    } | null,
  ): boolean {
    return Boolean(
      state?.cloudWorkplaceId &&
      state.syncMode === 'automatic' &&
      state.syncPausedReason !== 'deletion_pending' &&
      state.syncPausedReason !== 'cloud_expired' &&
      state.syncPausedReason !== 'installation_revoked',
    );
  }

  private reconcileRealtimeAfterRun(
    workplaceId: WorkplaceId,
    state: {
      cloudWorkplaceId?: string | null;
      syncMode: SyncMode;
      syncPausedReason: string | null;
    } | null,
    runRes: IncrementalSyncRunResult,
  ): void {
    if (runRes.skippedReason !== null) {
      this.pauseWorkplace(workplaceId);
    } else if (
      state?.cloudWorkplaceId &&
      state.syncMode === 'automatic' &&
      runRes.skippedReason === null
    ) {
      void this.ensureRealtimeSubscription(
        workplaceId,
        state?.cloudWorkplaceId ?? workplaceId,
      ).catch(error => {
        this.pauseWorkplace(workplaceId);
        logger.warn('[WorkplaceSyncWorker] Realtime ownership check failed', {
          workplaceId,
          error,
        });
      });
    }
  }

  /**
   * Switches a synced Workplace between per-Device 'automatic' and 'off' modes.
   * - 'off' pauses uploads and downloads while preserving offline edits, checkpoint, and outbox.
   * - 'automatic' re-subscribes Realtime hints and immediately resumes catch-up.
   */
  async setSyncMode(
    workplaceId: WorkplaceId,
    mode: SyncMode,
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult> {
    const existing = await workplaceSyncStateRepository.findState(workplaceId);
    if (!existing?.cloudWorkplaceId) {
      return emptyIncrementalSyncRunResult(workplaceId, 'not_synced', {
        checkpoint: existing?.lastAcceptedCheckpoint ?? 0,
      });
    }

    const updated = await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncMode: mode,
    });

    if (mode === 'off') {
      this.pauseWorkplace(workplaceId);
      return emptyIncrementalSyncRunResult(
        workplaceId,
        updated.syncPausedReason === 'installation_revoked' ? 'installation_revoked' : 'sync_off',
        {
          checkpoint: updated.lastAcceptedCheckpoint,
        },
      );
    }

    return this.runAutomatic(workplaceId, updated, options, true);
  }

  /** Explicit user "Sync now" trigger (bypasses retry backoff timers; respects 'off' mode). */
  async syncNow(
    workplaceId: WorkplaceId,
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult> {
    const state = await workplaceSyncStateRepository.findState(workplaceId);
    return this.runAutomatic(workplaceId, state, options, true);
  }

  /** Runs catch-up across all enrolled local Workplaces in automatic mode. */
  async catchUpAll(
    reason: 'startup' | 'foreground' | 'reconnect' | 'manual',
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult[]> {
    if (this.stopping || (!this.providedClient && !isSupabaseConfigured())) return [];
    const run = (async () => {
      const states = await workplaceSyncStateRepository.listSyncedStates();
      const results: IncrementalSyncRunResult[] = [];
      for (const state of states) {
        if (this.stopping) break;
        if (
          state.syncMode !== 'automatic' ||
          state.syncPausedReason === 'cloud_expired' ||
          state.syncPausedReason === 'installation_revoked'
        ) {
          this.pauseWorkplace(state.workplaceId);
          continue;
        }
        try {
          results.push(await this.runAutomatic(state.workplaceId, state, options));
        } catch (error) {
          logger.warn('[WorkplaceSyncWorker] Catch-up failed', {
            workplaceId: state.workplaceId,
            reason,
            error,
          });
        }
      }
      return results;
    })();
    this.activeCatchUps.add(run);
    try {
      return await run;
    } finally {
      this.activeCatchUps.delete(run);
    }
  }

  private async runAutomatic(
    workplaceId: WorkplaceId,
    state: {
      cloudWorkplaceId?: string | null;
      syncMode: SyncMode;
      syncPausedReason: string | null;
      lastAcceptedCheckpoint?: number;
    } | null,
    options: IncrementalSyncOptions,
    forceRetry = false,
  ): Promise<IncrementalSyncRunResult> {
    if (state?.syncPausedReason === 'installation_revoked') {
      this.pauseWorkplace(workplaceId);
      return emptyIncrementalSyncRunResult(workplaceId, 'installation_revoked', {
        checkpoint: state.lastAcceptedCheckpoint ?? 0,
      });
    }
    let ownerFailure: IncrementalSyncRunResult['skippedReason'];
    try {
      ownerFailure = await this.syncService.checkOwner(workplaceId, options.enrollment);
    } catch (error) {
      this.pauseWorkplace(workplaceId);
      throw error;
    }
    if (ownerFailure) {
      this.pauseWorkplace(workplaceId);
      return emptyIncrementalSyncRunResult(workplaceId, ownerFailure);
    }
    this.setWorkplaceSyncing(workplaceId, true);
    try {
      const runRes = await this.syncService.syncWorkplace(workplaceId, {
        ...options,
        ...(forceRetry ? { forceRetry: true } : {}),
      });
      if (runRes.skippedReason === 'installation_revoked') requestInstallationCheck();
      this.reconcileRealtimeAfterRun(workplaceId, state, runRes);
      this.enqueueOutboxRetryLookup(workplaceId, runRes);
      return runRes;
    } finally {
      this.setWorkplaceSyncing(workplaceId, false);
    }
  }

  private enqueueOutboxRetryLookup(
    workplaceId: WorkplaceId,
    runRes: IncrementalSyncRunResult,
  ): void {
    if (
      !this.running ||
      this.stopping ||
      this.appState !== 'active' ||
      runRes.skippedReason !== null
    ) {
      this.clearOutboxRetryTimer(workplaceId);
      return;
    }
    const lookup = this.scheduleOutboxRetry(workplaceId, runRes.retryRequested)
      .catch(error => {
        logger.warn('[WorkplaceSyncWorker] Retry lookup failed', { workplaceId, error });
      })
      .finally(() => {
        this.pendingRetryLookups.delete(lookup);
      });
    this.pendingRetryLookups.add(lookup);
  }

  private async scheduleOutboxRetry(workplaceId: WorkplaceId, forceBackoff = false): Promise<void> {
    const nowMs = Date.now();
    const [nextRetryAt, state] = await Promise.all([
      syncOutboxRepository.findEarliestNextRetryAt(workplaceId),
      workplaceSyncStateRepository.findState(workplaceId),
    ]);
    this.clearOutboxRetryTimer(workplaceId);
    if (!this.running || this.stopping || this.appState !== 'active') return;
    if (
      !state?.cloudWorkplaceId ||
      state.syncMode !== 'automatic' ||
      state.syncPausedReason !== null
    ) {
      this.retryAttemptByWorkplace.delete(workplaceId);
      return;
    }

    if (nextRetryAt == null && !forceBackoff) {
      this.retryAttemptByWorkplace.delete(workplaceId);
      return;
    }

    const attempt = this.retryAttemptByWorkplace.get(workplaceId) ?? 0;
    const backoff = computeRetryBackoffMs(attempt);
    const dueIn = nextRetryAt == null ? 0 : nextRetryAt - nowMs;
    const delayMs = dueIn <= 0 ? backoff : forceBackoff ? Math.min(dueIn, backoff) : dueIn;
    if (forceBackoff || dueIn <= 0) this.retryAttemptByWorkplace.set(workplaceId, attempt + 1);
    else this.retryAttemptByWorkplace.delete(workplaceId);

    const timer = setTimeout(() => {
      this.retryTimersByWorkplace.delete(workplaceId);
      if (!this.running || this.stopping || this.appState !== 'active') return;
      void workplaceSyncStateRepository
        .findState(workplaceId)
        .then(current => {
          if (!this.running || this.stopping || this.appState !== 'active') return;
          if (
            !current?.cloudWorkplaceId ||
            current.syncMode !== 'automatic' ||
            current.syncPausedReason
          )
            return;
          return this.runAutomatic(workplaceId, current, {});
        })
        .catch(error => {
          logger.warn('[WorkplaceSyncWorker] Scheduled outbox retry failed', {
            workplaceId,
            error,
          });
        });
    }, delayMs);
    this.retryTimersByWorkplace.set(workplaceId, timer);
  }

  private clearOutboxRetryTimer(workplaceId: WorkplaceId): void {
    const timer = this.retryTimersByWorkplace.get(workplaceId);
    if (!timer) return;
    clearTimeout(timer);
    this.retryTimersByWorkplace.delete(workplaceId);
  }

  /** Subscribes to Realtime INSERT hints on workplace_sync_hints for one Workplace. */
  async ensureRealtimeSubscription(
    workplaceId: WorkplaceId,
    cloudWorkplaceId: string = workplaceId,
  ): Promise<void> {
    if (this.channelsByWorkplace.has(workplaceId)) return;
    const transition = getAccountTransitionSnapshot();
    if (await this.syncService.checkOwner(workplaceId)) {
      this.pauseWorkplace(workplaceId);
      return;
    }
    const current = await workplaceSyncStateRepository.findState(workplaceId);
    const latestTransition = getAccountTransitionSnapshot();
    if (
      !this.running ||
      latestTransition.pending ||
      latestTransition.generation !== transition.generation ||
      !this.canSubscribeRealtime(current) ||
      current?.cloudWorkplaceId !== cloudWorkplaceId
    )
      return;
    const client = this.client;
    if (!client) return;

    let hasSubscribedOnce = false;
    const channel = client
      .channel(`workplace-sync:${workplaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workplace_sync_hints',
          filter: `workplace_id=eq.${cloudWorkplaceId}`,
        },
        () => {
          // Realtime is strictly a wake-up hint; never apply event payload directly.
          this.handleRealtimeHint(workplaceId);
        },
      )
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribedOnce) {
            requestInstallationCheck();
            // Channel reconnected after a drop — run cursor-based catch-up for missed hints.
            this.handleRealtimeHint(workplaceId);
          }
          hasSubscribedOnce = true;
        }
      });

    this.channelsByWorkplace.set(workplaceId, channel);
  }
}

export const workplaceSyncWorker = new WorkplaceSyncWorker();
