import { Observable, tap } from 'rxjs';

import { WorkplaceId } from '@/src/types/ids';
import { createDisposableReplay } from '@/src/services/reactive/disposableReplay';
import { logger } from '@/src/services/observability/logger';

export const REACTIVE_CACHE_NAMESPACES = {
  dashboard: 'reactive-data/dashboard',
  aggregatedAccountBalances: 'reactive/aggregated-account-balances',
  workplaceAccounts: 'reactive/workplace-accounts',
  workplaceJournalMeta: 'reactive/workplace-journal-meta',
  workplaceJournalLedgerStamp: 'reactive/workplace-journal-ledger-stamp',
  workplaceActiveCount: 'reactive/workplace-active-count',
  safeToSpend: 'reactive/safe-to-spend',
  insights: 'reactive/insights',
} as const;

type ReactiveCacheNamespace =
  (typeof REACTIVE_CACHE_NAMESPACES)[keyof typeof REACTIVE_CACHE_NAMESPACES];

type ReactiveCacheEntry = {
  workplaceId: WorkplaceId;
  dispose: () => void;
  observable: Observable<unknown>;
  latest: () => unknown;
};

function cacheKey(
  namespace: ReactiveCacheNamespace,
  workplaceId: WorkplaceId,
  key: string,
): string {
  return `${namespace}:${workplaceId}:${key}`;
}

/**
 * Single owner for application-level reactive cache entries.
 *
 * Cache producers stay in their feature/service modules, but keyed streams,
 * workplace scoping, and disposal are owned here so invalidation cannot drift
 * across independent maps.
 */
class ReactiveCacheCoordinator {
  private readonly entries = new Map<string, ReactiveCacheEntry>();

  getOrCreate<T>(options: {
    namespace: ReactiveCacheNamespace;
    key: string;
    workplaceId: WorkplaceId;
    createSource: () => Observable<T>;
    decorate?: (observable: Observable<T>) => Observable<T>;
  }): Observable<T> {
    const entryKey = cacheKey(options.namespace, options.workplaceId, options.key);
    const existing = this.entries.get(entryKey);
    if (existing) {
      return existing.observable as Observable<T>;
    }

    let latest: T | undefined;
    const replay = createDisposableReplay(
      options.createSource().pipe(
        tap(value => {
          latest = value;
        }),
      ),
    );
    const observable = options.decorate ? options.decorate(replay.observable) : replay.observable;
    this.entries.set(entryKey, {
      workplaceId: options.workplaceId,
      dispose: () => {
        latest = undefined;
        replay.dispose();
      },
      latest: () => latest,
      observable,
    });
    return observable;
  }

  hasNamespace(namespace: ReactiveCacheNamespace): boolean {
    for (const key of this.entries.keys()) {
      if (key.startsWith(`${namespace}:`)) return true;
    }
    return false;
  }

  /** Read an already running projection without starting a subscription during render. */
  peek<T>(namespace: ReactiveCacheNamespace, workplaceId: WorkplaceId, key: string): T | undefined {
    return this.entries.get(cacheKey(namespace, workplaceId, key))?.latest() as T | undefined;
  }

  has(namespace: ReactiveCacheNamespace, workplaceId: WorkplaceId, key: string): boolean {
    return this.entries.has(cacheKey(namespace, workplaceId, key));
  }

  clearNamespace(namespace: ReactiveCacheNamespace, workplaceId?: WorkplaceId): void {
    this.clearNamespaces([namespace], workplaceId);
  }

  clearNamespaces(namespaces: readonly ReactiveCacheNamespace[], workplaceId?: WorkplaceId): void {
    const namespaceSet = new Set(namespaces);
    for (const [key, entry] of this.entries) {
      const namespace = key.slice(0, key.indexOf(':')) as ReactiveCacheNamespace;
      if (!namespaceSet.has(namespace)) continue;
      if (workplaceId !== undefined && entry.workplaceId !== workplaceId) continue;

      this.evict(key, entry);
    }
  }

  clearAll(workplaceId?: WorkplaceId): void {
    for (const [key, entry] of this.entries) {
      if (workplaceId !== undefined && entry.workplaceId !== workplaceId) continue;

      this.evict(key, entry);
    }
  }

  // Eviction runs after Workplace deletes and switches have committed, so a
  // failing teardown must not surface as a failed operation.
  private evict(key: string, entry: ReactiveCacheEntry): void {
    this.entries.delete(key);
    try {
      entry.dispose();
    } catch (error) {
      logger.warn('[ReactiveCache] Failed to dispose cache entry', { key, error });
    }
  }
}

export const reactiveCacheCoordinator = new ReactiveCacheCoordinator();
