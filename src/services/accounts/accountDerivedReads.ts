import { AccountType } from '@/src/types/enums';
import { AccountBalance } from '@/src/types/domainReadModels';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { Animation } from '@/src/constants';
import Transaction from '@/src/data/models/Transaction';

import { accountLedgerMetricsQueries } from '@/src/data/repositories/account/AccountLedgerMetricsQueries';
import { accountListMetricsQueries } from '@/src/data/repositories/account/AccountListMetricsQueries';
import { transactionRawMetricsQueries } from '@/src/data/repositories/raw/TransactionRawMetricsQueries';
import { fetchSequentiallyInChunks } from '@/src/data/repositories/fetchSequentiallyInChunks';
import {
  transactionQueryRepository,
  transactionObserveQueries,
} from '@/src/data/repositories/transaction';
import { accountQueries } from '@/src/services/accounts/accountQueries';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { firstFastDebounce } from '@/src/utils/rxjs-operators';
import { Observable, combineLatest, of, switchMap } from 'rxjs';

/**
 * Targeted single-account balance stream.
 * Invalidates on account identity or journal status changes — avoids workplace-wide
 * getAccountBalances scans used by list/dashboard aggregation.
 */
export function observeAccountBalance(
  workplaceId: WorkplaceId,
  accountId: AccountId | null,
): Observable<AccountBalance | null> {
  if (!accountId || !workplaceId) return of(null);

  return combineLatest([
    accountQueries.observeById(workplaceId, accountId),
    accountListMetricsQueries.observeLedgerRevision(workplaceId),
  ]).pipe(
    firstFastDebounce(Animation.dataRefreshDebounce),
    switchMap(async ([account]) => {
      if (!account) return null;
      return balanceReadService.getAccountBalance(accountId, workplaceId);
    }),
  );
}

/** Unreconciled transaction count/total for an account after its reconcile watermark. */
export function observeUnreconciledMetrics(
  workplaceId: WorkplaceId,
  accountId: AccountId | null,
  reconciledAt: number | null,
  accountType: AccountType,
): Observable<{ count: number; total: number }> {
  if (!accountId || !workplaceId) return of({ count: 0, total: 0 });
  return accountLedgerMetricsQueries.observeUnreconciledMetrics(
    workplaceId,
    accountId,
    reconciledAt,
    accountType,
  );
}

/** Period metrics for an account, kept behind the account read boundary. */
export function observeAccountPeriodMetrics(
  workplaceId: WorkplaceId,
  accountId: AccountId | null,
  startDate: number,
  endDate: number,
  accountType: AccountType,
  accountIds: AccountId[] = accountId ? [accountId] : [],
) {
  if (!accountId || !workplaceId) {
    return of({ totalIncrease: 0, totalDecrease: 0 });
  }
  return accountLedgerMetricsQueries.observePeriodMetrics(
    workplaceId,
    accountIds,
    startDate,
    endDate,
    accountType,
  );
}

/** Parent selection only needs the number of direct postings, independent of FX or rollups. */
export function observeDirectPostingCounts(workplaceId: WorkplaceId, accountIds: AccountId[]) {
  const boundaries = accountIds.map(accountId => ({ accountId, startDate: 0 }));
  return accountListMetricsQueries.observeLedgerRevision(workplaceId).pipe(
    firstFastDebounce(Animation.dataRefreshDebounce),
    switchMap(async () => {
      const counts = await transactionRawMetricsQueries.getAccountTransactionCounts(
        workplaceId,
        boundaries,
        Number.MAX_SAFE_INTEGER,
      );
      return new Map(accountIds.map(id => [id, { directTransactionCount: counts.get(id) ?? 0 }]));
    }),
  );
}

/** Chart-range transactions with running balance for rolling-balance series. */
export function observeAccountChartTransactions(
  workplaceId: WorkplaceId,
  accountId: AccountId | null,
  start: number,
  end: number,
): Observable<Transaction[]> {
  if (!accountId || !workplaceId) return of([]);
  return transactionObserveQueries.observeByAccountDateRange(workplaceId, accountId, start, end);
}

/** The account's own running balance just before `date`, where a period's chart starts. */
export function observeAccountOpeningBalance(
  workplaceId: WorkplaceId,
  accountId: AccountId | null,
  date: number,
): Observable<number> {
  if (!accountId || !workplaceId) return of(0);
  return transactionObserveQueries.observeBalanceBefore(workplaceId, accountId, date);
}

/** Publish the entire parent chart together, including accounts quiet during the window. */
export function observeAccountGroupChart(
  workplaceId: WorkplaceId,
  accountIds: AccountId[],
  start: number,
  end: number,
) {
  return accountListMetricsQueries.observeLedgerRevision(workplaceId).pipe(
    firstFastDebounce(Animation.dataRefreshDebounce),
    switchMap(async () => {
      const [transactions, openingBalances] = await Promise.all([
        transactionQueryRepository.findByAccountsAndDateRange(workplaceId, accountIds, start, end),
        fetchSequentiallyInChunks(accountIds, async ids => {
          const balances = await transactionRawMetricsQueries.getLatestBalancesRaw(
            workplaceId,
            [...ids],
            start,
            'chartOpening',
          );
          return ids.map(id => balances.get(id) ?? 0);
        }),
      ]);
      return { transactions, openingBalances };
    }),
  );
}
