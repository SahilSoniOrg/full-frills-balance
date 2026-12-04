import { AppConfig } from '@/src/constants';
import Account from '@/src/data/models/Account';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { transactionInsightQueries } from '@/src/data/repositories/transaction/TransactionInsightQueries';
import { transactionRawPatternQueries } from '@/src/data/repositories/raw/TransactionRawPatternQueries';
import { startTrace } from '@/src/services/observability/TraceService';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { BehaviorSubject, combineLatest, firstValueFrom, Observable, of, timer } from 'rxjs';
import { switchMap, take } from 'rxjs/operators';
import { AccountType } from '@/src/types/enums';
import { WorkplaceId } from '@/src/types/ids';
import {
  observeWorkplaceAccounts,
  observeWorkplaceJournalMeta,
} from '@/src/services/reactive/reactiveWorkplaceObserves';
import {
  reactiveCacheCoordinator,
  REACTIVE_CACHE_NAMESPACES,
} from '@/src/services/reactive/ReactiveCacheCoordinator';
import { calculateInsights } from './insightCalculator';
import { Insight } from './insightTypes';

export class InsightService {
  private refreshTrigger = new BehaviorSubject<void>(undefined);

  /**
   * Pre-warms pattern matching observation in the background.
   * Triggers heavy SQL queries and pattern analysis during the splash screen
   * phase without blocking the first render.
   */
  async preWarm(workplaceId: WorkplaceId): Promise<void> {
    try {
      // Trigger the pattern matching chain and wait for the first emission.
      // This ensures repository caches are primed and initial analysis is done.
      await firstValueFrom(this.observePatterns(workplaceId).pipe(take(1)));
    } catch (error) {
      logger.warn('[InsightService] Pre-warm failed', { error });
    }
  }

  /**
   * Disposes internal pattern observations, optionally for one workplace.
   */
  clearCache(workplaceId?: WorkplaceId): void {
    reactiveCacheCoordinator.clearNamespace(REACTIVE_CACHE_NAMESPACES.insights, workplaceId);
  }

  observeDismissedPatterns(workplaceId: WorkplaceId): Observable<Insight[]> {
    return this.observePatternsInternal(workplaceId, true);
  }

  observePatterns(workplaceId: WorkplaceId): Observable<Insight[]> {
    return this.observePatternsInternal(workplaceId, false);
  }

  private observePatternsInternal(
    workplaceId: WorkplaceId,
    onlyDismissed: boolean,
  ): Observable<Insight[]> {
    const cacheKey = `${workplaceId}_${onlyDismissed}`;
    const insightsConfig = AppConfig.insights;
    const lookbackDays = insightsConfig.lookbackDays;

    const oneHour = insightsConfig.refreshIntervalMs;

    const obs$: Observable<Insight[]> = timer(0, oneHour).pipe(
      switchMap(() => {
        const ninetyDaysAgo = Date.now() - lookbackDays * AppConfig.time.msPerDay;

        return combineLatest([
          observeWorkplaceJournalMeta(workplaceId),
          observeWorkplaceAccounts(workplaceId),
          plannedPaymentRepository.observeActive(workplaceId),
          this.refreshTrigger,
          of(ninetyDaysAgo),
        ]);
      }),
      switchMap(async ([_, accounts, activePlannedPayments, __, ninetyDaysAgo]) => {
        const trace = startTrace('InsightService.observePatterns');
        const minCount = insightsConfig.minRecurringCount;

        // 1. Concurrent Fetch: Recurring candidates and Expense history
        trace.metric('fetch_data');
        const [recurringCandidates, expenseTransactions] = await Promise.all([
          transactionRawPatternQueries.getRecurringPatternsRaw(
            workplaceId,
            ninetyDaysAgo as number,
            minCount,
          ),
          transactionInsightQueries.findActiveMetadata(
            workplaceId,
            (accounts as Account[])
              .filter((a: Account) => a.accountType === AccountType.EXPENSE)
              .map((a: Account) => a.id),
            ninetyDaysAgo as number,
            Date.now(),
          ),
        ]);

        // 2. Offload Calculation (Database already did most of the work)
        const finalPatterns = calculateInsights({
          recurringCandidates,
          expenseTransactions,
          accounts: accounts as Account[],
          activePlannedPayments,
          workplaceId,
        });

        trace.end();
        const dismissedIds = preferences.insights.dismissedPatternIds(workplaceId);
        if (onlyDismissed) {
          return finalPatterns.filter((p: Insight) => dismissedIds.includes(p.id));
        }
        return finalPatterns.filter((p: Insight) => !dismissedIds.includes(p.id));
      }),
    );

    return reactiveCacheCoordinator.getOrCreate({
      namespace: REACTIVE_CACHE_NAMESPACES.insights,
      key: cacheKey,
      workplaceId,
      createSource: () => obs$,
    });
  }

  async dismissPattern(workplaceId: WorkplaceId, id: string): Promise<void> {
    await workplaceSettingsRepository.patch(workplaceId, current => {
      if (current.dismissedPatternIds.includes(id)) return null;
      return { dismissedPatternIds: [...current.dismissedPatternIds, id] };
    });
    this.refreshTrigger.next(undefined);
  }

  async undismissPattern(workplaceId: WorkplaceId, id: string): Promise<void> {
    await workplaceSettingsRepository.patch(workplaceId, current => {
      if (!current.dismissedPatternIds.includes(id)) return null;
      return { dismissedPatternIds: current.dismissedPatternIds.filter(patternId => patternId !== id) };
    });
    this.refreshTrigger.next(undefined);
  }
}

export const insightService = new InsightService();
