import { Animation, AppConfig } from '@/src/constants';
import { toPlainAccount, toPlainAccounts } from '@/src/data/models/Account';
import {
  resolvePlainAccountIcon,
  resolvePlainAccountIcons,
} from '@/src/presentation/mappers/accountPlainMapper';
import {
  observeAggregatedAccountBalances,
  peekAccountListBalances,
  type AggregatedAccountBalances,
} from '@/src/services/reactive/reactiveAggregatedBalances';
import {
  clearReactiveWorkplaceAccountsAndJournalMetaCache,
  observeWorkplaceAccounts,
  observeWorkplaceJournalMeta,
  observeWorkplaceActiveTransactionCount,
} from '@/src/services/reactive/reactiveWorkplaceObserves';
import { createAccountTreeSnapshot } from '@/src/domain/accounts/accountTree';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { exchangeRateRepository } from '@/src/data/repositories/ExchangeRateRepository';
import { firstFastDebounce } from '@/src/utils/rxjs-operators';
import { observeEnrichedJournals } from '@/src/services/journal/journalTimelineReadModel';
import { WealthSummary } from '@/src/services/wealth-service';
import { accountQueryRepository } from '@/src/data/repositories/account';
import { AccountBalance, EnrichedJournal } from '@/src/types/domainReadModels';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { PlainAccount } from '@/src/types/plainDtos';
import { logger } from '@/src/services/observability/logger';
import { firstValueFrom, combineLatest, Observable, switchMap, map, tap } from 'rxjs';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { startTrace } from '@/src/services/observability/TraceService';
import {
  reactiveCacheCoordinator,
  REACTIVE_CACHE_NAMESPACES,
} from '@/src/services/reactive/ReactiveCacheCoordinator';

function withFirstEmissionMetric<T>(
  source$: Observable<T>,
  metricName: string,
  context?: Record<string, unknown>,
): Observable<T> {
  return new Observable<T>(subscriber => {
    const subStart = performance.now();
    let firstEmission = true;
    const sub = source$.subscribe({
      next: value => {
        if (firstEmission) {
          const duration = performance.now() - subStart;
          logger.metric(metricName, duration, { ...context, hit: duration < 50 });
          firstEmission = false;
        }
        subscriber.next(value);
      },
      error: err => subscriber.error(err),
      complete: () => subscriber.complete(),
    });
    return () => sub.unsubscribe();
  });
}

/**
 * Consolidated reactive data for dashboard widgets.
 * Eliminates duplicate subscriptions by providing a single source of truth.
 */
export interface DashboardData {
  accounts: PlainAccount[];
  enrichedJournals: EnrichedJournal[];
  balances: AccountBalance[];
  wealthSummary: WealthSummary;
}

export interface LiveAccountsSummaryData {
  accounts: PlainAccount[];
  balances: AccountBalance[];
  wealthSummary: WealthSummary;
}

// Each recalculation emits a new aggregate, even when Watermelon reuses its
// model objects. Share only that emission's projection across dashboard and tabs.
const accountSummaries = new WeakMap<AggregatedAccountBalances, LiveAccountsSummaryData>();

function projectAccounts(base: AggregatedAccountBalances): LiveAccountsSummaryData {
  const existing = accountSummaries.get(base);
  if (existing) return existing;
  const summary = {
    accounts: resolvePlainAccountIcons(toPlainAccounts(base.accounts)),
    balances: Array.from(base.balancesMap.values()),
    wealthSummary: base.wealthSummary,
  };
  accountSummaries.set(base, summary);
  return summary;
}

export interface AccountDashboardData {
  account: PlainAccount | null;
  balance: AccountBalance | null;
  subAccounts: AccountBalance[];
  allAccounts: PlainAccount[];
}

/**
 * ReactiveDataService - Centralized observable management for dashboard data.
 *
 * Consolidates multiple repository subscriptions into shared observables
 * to eliminate duplicate subscriptions and reduce re-render overhead.
 *
 * Uses explicitly owned replay streams to multicast emissions to all subscribers.
 *
 * Workplace base observes live in `reactiveWorkplaceObserves` — import those
 * directly instead of pass-through helpers on this service.
 */
class ReactiveDataService {
  /**
   * Clears all cached observables. Primarily used for unit test isolation.
   */
  clearCache(workplaceId?: WorkplaceId): void {
    reactiveCacheCoordinator.clearAll(workplaceId);
  }

  /** Drop the shared dashboard projection. Lists and details are screen-scoped. */
  invalidateAccountCaches(workplaceId?: WorkplaceId): void {
    reactiveCacheCoordinator.clearNamespace(REACTIVE_CACHE_NAMESPACES.dashboard, workplaceId);
  }

  /**
   * Background hydration pass for reactive streams.
   * Call this during app bootstrap to pre-calculate and cache expensive data
   * like the dashboard and optimized account list before the user navigates to those screens.
   */
  async preWarm(targetCurrency: string, workplaceId: WorkplaceId): Promise<void> {
    const trace = startTrace('ReactiveDataService.preWarm');
    try {
      // Keep shared aggregates warm and seed the accounts snapshot. The list's
      // own projection is released after its first emission, until the tab focuses.
      await Promise.allSettled([
        firstValueFrom(this.observeDashboardData(targetCurrency, workplaceId)),
        firstValueFrom(this.observeOptimizedAccountList(targetCurrency, workplaceId)),
      ]);
      logger.info('[ReactiveDataService] Pre-warm complete');
    } catch (error) {
      logger.warn('[ReactiveDataService] Pre-warm failed', { error });
    } finally {
      trace.end();
    }
  }

  /**
   * Get or create the shared dashboard data observable for the given currency and workplace.
   */
  observeDashboardData(
    targetCurrency: string,
    workplaceId: WorkplaceId,
  ): Observable<DashboardData> {
    const cacheKey = `${targetCurrency}_${workplaceId}`;
    // Cap to 1 entry: currency changes are rare; evict any stale graph immediately
    // so we don't accumulate dangling combineLatest chains over the bridge.
    if (
      !reactiveCacheCoordinator.has(REACTIVE_CACHE_NAMESPACES.dashboard, workplaceId, cacheKey) &&
      reactiveCacheCoordinator.hasNamespace(REACTIVE_CACHE_NAMESPACES.dashboard)
    ) {
      this.invalidateAccountCaches();
      reactiveCacheCoordinator.clearNamespace(REACTIVE_CACHE_NAMESPACES.aggregatedAccountBalances);
      clearReactiveWorkplaceAccountsAndJournalMetaCache();
    }

    return reactiveCacheCoordinator.getOrCreate({
      namespace: REACTIVE_CACHE_NAMESPACES.dashboard,
      key: cacheKey,
      workplaceId,
      createSource: () =>
        combineLatest([
          // Optimized: Derive from the high-performance SQL balance stream
          observeAggregatedAccountBalances(targetCurrency, workplaceId),
          observeEnrichedJournals(
            workplaceId,
            AppConfig.pagination.dashboardPageSize,
            undefined,
            undefined,
            undefined,
          ),
        ]).pipe(
          map(([base, enrichedJournals]) => ({ ...projectAccounts(base), enrichedJournals })),
          tap(data => {
            // Persist for Instant Boot on next launch
            snapshotService.deferDashboardSnapshot(workplaceId, data);
          }),
        ),
      decorate: observable =>
        withFirstEmissionMetric(observable, 'Hydration.Hit.Dashboard', {
          currency: targetCurrency,
        }),
    });
  }

  /**
   * Screen-scoped Accounts projection over shared aggregate balances. Releasing
   * it on tab blur stops DTO mapping and snapshot writes for the hidden list.
   */
  observeOptimizedAccountList(
    targetCurrency: string,
    workplaceId: WorkplaceId,
  ): Observable<LiveAccountsSummaryData> {
    return withFirstEmissionMetric(
      observeAggregatedAccountBalances(targetCurrency, workplaceId).pipe(
        map(projectAccounts),
        tap(data => {
          // Persist for Instant Boot / Remount on Accounts Screen
          snapshotService.deferCustomSnapshot(workplaceId, 'accounts_list_data', data);
        }),
      ),
      'Hydration.Hit.AccountList',
    );
  }

  /**
   * Prefer the current dashboard balance emission, falling back to disk on cold start.
   */
  getAccountsListSnapshot(
    workplaceId: WorkplaceId,
    targetCurrency: string,
  ): LiveAccountsSummaryData | null {
    const live = peekAccountListBalances(targetCurrency, workplaceId);
    if (live) return projectAccounts(live);
    return snapshotService.getCustomSnapshot<LiveAccountsSummaryData>(
      workplaceId,
      'accounts_list_data',
    );
  }

  /**
   * Screen-scoped account details. Unsubscribing releases the detail graph;
   * workplace base observations remain shared with the dashboard and account list.
   */
  observeAccountDashboard(
    accountId: AccountId,
    targetCurrency: string,
    workplaceId: WorkplaceId,
  ): Observable<AccountDashboardData> {
    return withFirstEmissionMetric(
      combineLatest([
        // Snapshot model values before crossing async boundaries: WatermelonDB
        // mutates the same model objects on later emissions.
        observeWorkplaceAccounts(workplaceId).pipe(
          map(accounts => resolvePlainAccountIcons(toPlainAccounts(accounts))),
        ),
        observeWorkplaceJournalMeta(workplaceId),
        observeWorkplaceActiveTransactionCount(workplaceId),
        exchangeRateRepository.observeRevision(),
      ]).pipe(
        firstFastDebounce(Animation.dataRefreshDebounce),
        switchMap(async ([plainAccounts]) => {
          const targetAccount = plainAccounts.find(a => a.id === accountId);
          if (!targetAccount) {
            const deletedAccount = await accountQueryRepository.findWithDeleted(
              workplaceId,
              accountId,
            );
            return {
              account: deletedAccount
                ? resolvePlainAccountIcon(toPlainAccount(deletedAccount))
                : null,
              balance: null,
              subAccounts: [],
              allAccounts: plainAccounts,
            };
          }

          // Detail hydration needs this subtree's balances and lifetime counts;
          // it must not recount every account or calculate workplace wealth.
          const descendants = createAccountTreeSnapshot(plainAccounts).getDescendants(accountId);
          const scopedIds = [accountId, ...descendants];
          const balances = await balanceReadService.getAccountBalances(
            workplaceId,
            undefined,
            targetCurrency,
            undefined,
            scopedIds,
          );
          const balance = balances.find(item => item.accountId === accountId) ?? null;
          const subBalances = balances.filter(item => descendants.has(item.accountId));

          return {
            account: targetAccount,
            balance,
            subAccounts: subBalances,
            allAccounts: plainAccounts,
          };
        }),
      ),
      'Hydration.Hit.AccountDetails',
      { accountId },
    );
  }
}

export const reactiveDataService = new ReactiveDataService();
