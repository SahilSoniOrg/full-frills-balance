import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { logger } from '@/src/services/observability/logger';
import type { WorkplaceId } from '@/src/types/ids';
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

  /** Explicit user "Sync now" trigger (bypasses retry backoff timers). */
  syncNow(
    workplaceId: WorkplaceId,
    options: IncrementalSyncOptions = {},
  ): Promise<IncrementalSyncRunResult> {
    this.ensureRealtimeSubscription(workplaceId);
    return this.syncService.syncWorkplace(workplaceId, {
      ...options,
      forceRetry: true,
    });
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
      if (state.syncMode !== 'automatic' || state.syncPausedReason === 'update_required') {
        continue;
      }
      this.ensureRealtimeSubscription(state.workplaceId);
      try {
        const res = await this.syncService.syncWorkplace(state.workplaceId, options);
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

  /** Subscribes to Realtime INSERT hints on workplace_sync_events for one Workplace. */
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
          table: 'workplace_sync_events',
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
