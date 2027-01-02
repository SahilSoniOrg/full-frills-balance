import { AppConfig } from '@/src/constants/app-config';
import { accountQueryRepository } from '@/src/data/repositories/account';
import { balanceSnapshotRepository } from '@/src/data/repositories/BalanceSnapshotRepository';
import { transactionQueryRepository } from '@/src/data/repositories/transaction';
import { transactionRawMetricsQueries } from '@/src/data/repositories/raw/TransactionRawMetricsQueries';
import { currencyReadService } from '@/src/services/currency-read-service';
import { workplaceService } from '@/src/services/WorkplaceService';
import { AccountBalance } from '@/src/types/domainReadModels';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import { logger } from '@/src/services/observability/logger';
import { Trace, startTrace } from '@/src/services/observability/TraceService';
import { balanceHierarchyAggregator } from './balanceHierarchyAggregator';

export class BalanceReadService {
  /** Forecast inputs are already restricted to leaves, with no rollup or count needed. */
  async getLeafBalances(workplaceId: WorkplaceId, asOf: number, accountIds: AccountId[]) {
    const balances = await transactionRawMetricsQueries.getLatestBalancesRaw(
      workplaceId,
      accountIds,
      asOf,
    );
    return accountIds.map(accountId => ({ accountId, balance: balances.get(accountId) ?? 0 }));
  }

  /**
   * Returns an account's balance and transaction count as of a given date.
   * Logic integrated with snapshots and drift tracking.
   */
  async getAccountBalance(
    accountId: AccountId,
    workplaceId: WorkplaceId,
    cutoffDate: number = Number.MAX_SAFE_INTEGER,
  ): Promise<AccountBalance> {
    const account = await accountQueryRepository.find(workplaceId, accountId);
    if (!account) throw new Error(`Account ${accountId} not found`);

    const latestTx = await transactionQueryRepository.findLatestForAccount(
      workplaceId,
      accountId,
      cutoffDate,
    );

    if (!latestTx) {
      return {
        accountId: account.id,
        balance: 0,
        directBalance: 0,
        currencyCode: account.currencyCode,
        transactionCount: 0,
        directTransactionCount: 0,
        asOfDate: cutoffDate,
        accountType: account.accountType as AccountType,
        monthlyIncome: 0,
        monthlyExpenses: 0,
      };
    }

    const snapshot = await balanceSnapshotRepository.findLatestForAccount(
      workplaceId,
      accountId,
      cutoffDate,
    );
    let baseCount = 0;
    if (snapshot) {
      baseCount = snapshot.transactionCount;
    }

    const deltaCount = await transactionRawMetricsQueries.getAccountTransactionCounts(
      workplaceId,
      [
        {
          accountId,
          startDate: snapshot?.transactionDate || 0,
          afterTransactionId: snapshot?.transactionId,
          afterTransactionDate: snapshot?.transactionDate,
        },
      ],
      cutoffDate,
    );

    const totalCount = baseCount + (deltaCount.get(accountId) || 0);

    return {
      accountId: account.id,
      balance: latestTx.runningBalance || 0,
      directBalance: latestTx.runningBalance || 0,
      currencyCode: account.currencyCode,
      transactionCount: totalCount,
      directTransactionCount: totalCount,
      asOfDate: cutoffDate,
      accountType: account.accountType as AccountType,
      monthlyIncome: 0,
      monthlyExpenses: 0,
    };
  }

  /**
   * Gets balances for all active accounts in batch.
   */
  async getAccountBalances(
    workplaceId: WorkplaceId,
    asOfDate?: number,
    targetDefaultCurrency?: string,
    parentTrace?: Trace,
    requestedAccountIds?: AccountId[],
  ): Promise<AccountBalance[]> {
    const start = performance.now();
    const trace = parentTrace || startTrace('BalanceReadService.getAccountBalances');
    try {
      const wantedIds =
        requestedAccountIds && requestedAccountIds.length > 0 ? new Set(requestedAccountIds) : null;
      const accounts = (await accountQueryRepository.findAll(workplaceId)).filter(account =>
        wantedIds ? wantedIds.has(account.id) : true,
      );
      if (accounts.length === 0) return [];
      trace.metric('fetchAccounts');

      const cutoffDate = asOfDate ?? Number.MAX_SAFE_INTEGER;
      const accountIds = accounts.map(a => a.id);

      if (!targetDefaultCurrency) {
        targetDefaultCurrency = await workplaceService.getCurrency(workplaceId);
      }

      // Phase 1: Metadata & Snapshots (Parallel)
      const [latestSnapshotsMap, currencyPrecisionMap] = await Promise.all([
        balanceSnapshotRepository.findLatestForAccountsRaw(workplaceId, accountIds, cutoffDate),
        currencyReadService.getAllPrecisions(),
      ]);
      trace.metric('fetchMetadata');

      const countInput = accounts.map(a => {
        const snapshot = latestSnapshotsMap.get(a.id);
        return {
          accountId: a.id,
          startDate: snapshot?.transactionDate || 0,
          afterTransactionId: snapshot?.transactionId,
          afterTransactionDate: snapshot?.transactionDate,
          afterTransactionCreatedAt: snapshot?.transactionCreatedAt,
        };
      });

      // Phase 2: Latest Balances & Transaction Counts (Single Pass Optimization)
      const { balances: latestBalancesMap, counts: deltaCountsMap } =
        await transactionRawMetricsQueries.getLatestBalancesAndCounts(
          workplaceId,
          countInput,
          cutoffDate,
        );
      trace.metric('fetchData');

      // 5. Map results to AccountBalance objects
      const balances = accounts.map(account => {
        const snapshot = latestSnapshotsMap.get(account.id);
        const baseCount = snapshot?.transactionCount || 0;
        const deltaCount = deltaCountsMap.get(account.id) || 0;
        const totalCount = baseCount + deltaCount;
        const balanceValue = latestBalancesMap.get(account.id) || 0;

        return {
          accountId: account.id,
          balance: balanceValue,
          directBalance: balanceValue,
          currencyCode: account.currencyCode,
          transactionCount: totalCount,
          directTransactionCount: totalCount,
          asOfDate: cutoffDate,
          accountType: account.accountType as AccountType,
          monthlyIncome: 0,
          monthlyExpenses: 0,
        } as AccountBalance;
      });

      const balancesMap = new Map(balances.map(b => [b.accountId, b]));

      await balanceHierarchyAggregator.aggregateBalances(
        accounts,
        balancesMap,
        currencyPrecisionMap,
        targetDefaultCurrency,
        trace,
      );
      trace.metric('aggregate');

      const duration = Math.round(performance.now() - start);
      if (duration > AppConfig.performance.slowBalanceThresholdMs) {
        logger.info(
          `[BalanceReadService] getAccountBalances took ${duration}ms (${accounts.length} accounts)`,
        );
      }

      return Array.from(balancesMap.values());
    } catch (error) {
      logger.error('Failed to get account balances:', error);
      throw error;
    } finally {
      if (!parentTrace) trace.end();
    }
  }
}

export const balanceReadService = new BalanceReadService();
