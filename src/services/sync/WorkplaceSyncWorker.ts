import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { logger } from '@/src/services/observability/logger';
import type { WorkplaceId } from '@/src/types/ids';
import type { SyncMode } from './outboxContracts';
import { getSupabaseClient } from './supabaseClient';
import { isSupabaseConfigured } from './supabaseConfig';
import {
  workplaceIncrementalSyncService,
  WorkplaceIncrementalSyncService,
  type IncrementalSyncOptions,
  type IncrementalSyncRunResult,
} from './WorkplaceIncrementalSyncService';

const REALTIME_HINT_DEBOUNCE_MS = 250;

/**
 * Coordinates automatic incremental sync triggers for enrolled Workplaces:
 * - App startup catch-up
 * - App foreground catch-up
 * - Network / Realtime reconnect catch-up
 * - Supabase Realtime wake-up hints (never applies Realtime payload directly; always pulls by cursor)
 * - Explicit "Sync now" user trigger
 */
export class WorkplaceSyncWorker {
  private readonly syncService: WorkplaceIncrementalSyncService;
  private running = false;
  private appState: AppStateStatus = AppState.currentState;
  private appStateSub: { remove: () => void } | null = null;
  private onlineCleanup: (() => void) | null = null;
  private readonly channelsByWorkplace = new Map<WorkplaceId, RealtimeChannel>();
  private readonly hintTimersByWorkplace = new Map<WorkplaceId, ReturnType<typeof setTimeout>>();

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
    try {
      return getSupabaseClient();
    } catch {
      return null;
    }
  }

  /** Starts startup, foreground, reconnect, and Realtime hint listeners. Returns a stop callback. */
  start(): () => void {
    if (this.running) return () => this.stop();
    this.running = true;

    // 1. Startup catch-up + subscribe Realtime wake-up hints
    void this.catchUpAll('startup');

    // 2. App foreground catch-up
    this.appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const prev = this.appState;
      this.appState = nextState;
      if ((prev === 'inactive' || prev === 'background') && nextState === 'active') {
        void this.catchUpAll('foreground');
      }
    });

    // 3. Reconnect catch-up on web (and Realtime channel SUBSCRIBED reconnect on all platforms)
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.addEventListener) {
      const onOnline = () => {
        void this.catchUpAll('reconnect');
      };
      window.addEventListener('online', onOnline);
      this.onlineCleanup = () => window.removeEventListener('online', onOnline);
    }

    return () => this.stop();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.appStateSub?.remove();
    this.appStateSub = null;
    this.onlineCleanup?.();
    this.onlineCleanup = null;
    for (const timer of this.hintTimersByWorkplace.values()) {
      clearTimeout(timer);
    }
    this.hintTimersByWorkplace.clear();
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

  /** Triggered when a Realtime wake-up hint arrives; debounced and always pulls via cursor. */
  handleRealtimeHint(workplaceId: WorkplaceId, options: IncrementalSyncOptions = {}): void {
    const existing = this.hintTimersByWorkplace.get(workplaceId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.hintTimersByWorkplace.delete(workplaceId);
      void this.syncService.syncWorkplace(workplaceId, options).catch(error => {
        logger.warn('[WorkplaceSyncWorker] Realtime-triggered catch-up failed', {
          workplaceId,
          error,
        });
      });
    }, REALTIME_HINT_DEBOUNCE_MS);
    this.hintTimersByWorkplace.set(workplaceId, timer);
  }

  /** Observes live sync state (mode, checkpoint, lastSyncedAt, error, paused reason) for a Workplace. */
  observeWorkplaceSyncState(workplaceId: WorkplaceId) {
    return workplaceSyncStateRepository.observeState(workplaceId);
  }

  /** Cancels pending Realtime hint timers and unsubscribes the Realtime channel for one Workplace. */
  pauseWorkplace(workplaceId: WorkplaceId): void {
    const timer = this.hintTimersByWorkplace.get(workplaceId);
    if (timer) {
      clearTimeout(timer);
      this.hintTimersByWorkplace.delete(workplaceId);
    }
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
      state.syncPausedReason !== 'update_required' &&
      state.syncPausedReason !== 'deletion_pending' &&
      state.syncPausedReason !== 'cloud_expired',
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
    if (
      runRes.pausedForUnsupportedContract ||
      runRes.skippedReason === 'deletion_pending' ||
      runRes.skippedReason === 'cloud_expired' ||
      runRes.skippedReason === 'update_required'
    ) {
      this.pauseWorkplace(workplaceId);
    } else if (
      state?.cloudWorkplaceId &&
      state.syncMode === 'automatic' &&
      runRes.skippedReason === null
    ) {
      this.ensureRealtimeSubscription(workplaceId);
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
      return {
        workplaceId,
        skippedReason: 'not_synced',
        pushedAppliedCount: 0,
        pushedDuplicateCount: 0,
        pushedConvergedCount: 0,
        pushedConflictCount: 0,
        pushedHeldCount: 0,
        pushedValidationFailureCount: 0,
        pulledEntryCount: 0,
        pullConflictCount: 0,
        checkpoint: existing?.lastAcceptedCheckpoint ?? 0,
        pausedForUnsupportedContract: false,
      };
    }

    const updated = await workplaceSyncStateRepository.upsertState(workplaceId, {
      syncMode: mode,
    });

    if (mode === 'off') {
      this.pauseWorkplace(workplaceId);
      return {
        workplaceId,
        skippedReason: 'sync_off',
        pushedAppliedCount: 0,
        pushedDuplicateCount: 0,
        pushedConvergedCount: 0,
        pushedConflictCount: 0,
        pushedHeldCount: 0,
        pushedValidationFailureCount: 0,
        pulledEntryCount: 0,
        pullConflictCount: 0,
        checkpoint: updated.lastAcceptedCheckpoint,
        pausedForUnsupportedContract: updated.syncPausedReason === 'update_required',
      };
    }

    if (this.canSubscribeRealtime(updated)) {
      this.ensureRealtimeSubscription(workplaceId);
    } else {
      this.pauseWorkplace(workplaceId);
    }
    const runRes = await this.syncService.syncWorkplace(workplaceId, {
      ...options,
      forceRetry: true,
    });
    this.reconcileRealtimeAfterRun(workplaceId, updated, runRes);
    return runRes;
  }

  /** Explicit user "Sync now" trigger (bypasses retry backoff timers; respects 'off' mode). */
  async syncNow(
    workplaceId: WorkplaceId,
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult> {
    const state = await workplaceSyncStateRepository.findState(workplaceId);
    if (this.canSubscribeRealtime(state)) {
      this.ensureRealtimeSubscription(workplaceId);
    }
    const runRes = await this.syncService.syncWorkplace(workplaceId, {
      ...options,
      forceRetry: true,
      retryUnsupportedContract: true,
    });
    this.reconcileRealtimeAfterRun(workplaceId, state, runRes);
    return runRes;
  }

  /** Runs catch-up across all enrolled local Workplaces in automatic mode. */
  async catchUpAll(
    reason: 'startup' | 'foreground' | 'reconnect' | 'manual',
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult[]> {
    if (!this.providedClient && !isSupabaseConfigured()) return [];
    const states = await workplaceSyncStateRepository.listSyncedStates();
    const results: IncrementalSyncRunResult[] = [];
    for (const state of states) {
      if (
        state.syncMode !== 'automatic' ||
        state.syncPausedReason === 'update_required' ||
        state.syncPausedReason === 'cloud_expired'
      ) {
        this.pauseWorkplace(state.workplaceId);
        continue;
      }
      if (this.canSubscribeRealtime(state)) {
        this.ensureRealtimeSubscription(state.workplaceId);
      } else {
        this.pauseWorkplace(state.workplaceId);
      }
      try {
        const res = await this.syncService.syncWorkplace(state.workplaceId, options);
        this.reconcileRealtimeAfterRun(state.workplaceId, state, res);
        results.push(res);
      } catch (error) {
        logger.warn('[WorkplaceSyncWorker] Catch-up failed', {
          workplaceId: state.workplaceId,
          reason,
          error,
        });
      }
    }
    return results;
  }

  /** Subscribes to Realtime INSERT hints on workplace_sync_hints for one Workplace. */
  ensureRealtimeSubscription(workplaceId: WorkplaceId): void {
    if (this.channelsByWorkplace.has(workplaceId)) return;
    const client = this.client;
    if (!client || typeof client.channel !== 'function') return;

    let hasSubscribedOnce = false;
    const channel = client
      .channel(`workplace-sync:${workplaceId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'workplace_sync_hints',
          filter: `workplace_id=eq.${workplaceId}`,
        },
        () => {
          // Realtime is strictly a wake-up hint; never apply event payload directly.
          this.handleRealtimeHint(workplaceId);
        },
      )
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribedOnce) {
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
