import { isActiveJournalStatus } from '@/src/domain/journal/journalStatus';
import { Animation, AppConfig } from '@/src/constants';
import Account from '@/src/data/models/Account';
import Budget from '@/src/data/models/Budget';
import Journal from '@/src/data/models/Journal';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { journalQueryRepository } from '@/src/data/repositories/journal/journalQueryRepository';
import {
  journalObserveQueries,
  type ActiveJournalLedgerStamp,
} from '@/src/data/repositories/journal/JournalObserveQueries';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import { transactionQueryRepository } from '@/src/data/repositories/transaction';
import { findLatestAccountEvidence } from '@/src/data/repositories/transaction/freshnessEvidence';
import { DailyDelta } from '@/src/data/repositories/TransactionTypes';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { budgetReadService } from '@/src/services/budget/budgetReadService';
import { BudgetUsage } from '@/src/services/budget/types';
import { convertAmount } from '@/src/services/currencyConversion';
import { exchangeRateService } from '@/src/services/exchange-rate-service';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { AccountType } from '@/src/types/enums';
import {
  observeWorkplaceAccounts,
  observeWorkplaceActiveTransactionCount,
  observeWorkplaceActiveJournalLedgerStamp,
} from '@/src/services/reactive/reactiveWorkplaceObserves';
import { isLiquidAssetSubtype } from '@/src/domain/accounts/accountSubtypes';
import { effect } from '@/src/domain/accounting/BalanceEffects';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { roundToPrecision } from '@/src/domain/money/money';
import type { UnvaluedStartingBalance } from './types';
import {
  accountFreshnessFromEvidence,
  reviewIntervalDays,
  spendableAccountFreshness,
  type SpendableAccountFreshness,
} from '@/src/services/simulation/booksFreshness';
import { observeForecastDateBasis, type ForecastDateBasis } from './forecastDateBasis';
import { firstFastDebounce } from '@/src/utils/rxjs-operators';
import dayjs from 'dayjs';
import { combineLatest, EMPTY, from, merge, Observable, of } from 'rxjs';
import { catchError, map, retry, startWith, switchMap } from 'rxjs/operators';

/**
 * Fully resolved inputs for Safe-to-Spend projection (simulation + history assembly).
 * Internal to the simulation read-model family — not part of the public workplace handle.
 */
export type SafeToSpendInputSnapshot = {
  workplaceId: WorkplaceId;
  defaultCurrencyCode: string;
  safeToSpendDays: number;
  allAccounts: Account[];
  liquidAssets: Account[];
  liquidLiabilities: Account[];
  liquidAssetIds: AccountId[];
  budgets: Budget[];
  plannedPayments: PlannedPayment[];
  plannedJournals: Journal[];
  usages: BudgetUsage[];
  rawDeltas: DailyDelta[];
  hasUnvaluedEntries?: boolean;
  hasUnvaluedStartingBalances?: boolean;
  unvaluedStartingBalances?: UnvaluedStartingBalance[];
  startingBalances: Map<AccountId, number>;
  totalLiquidAssetsAmount: number;
  liabilityAccountBalances: { account: Account; balance: number }[];
  startOfToday: dayjs.Dayjs;
  lookbackDate: number;
  asOf: number;
  /** Newest posted or reversed journal date included in this calculation. */
  latestActiveJournalAt: number | null;
  /**
   * Same-day identity of the inputs already in memory. Null when a spot rate
   * can still change the number, in which case the full pass always runs.
   */
  reuseKey: string | null;
  accountFreshness: SpendableAccountFreshness[];
};

export type SafeToSpendInputOutcome =
  | {
      kind: 'empty';
      defaultCurrencyCode: string;
      workplaceId: WorkplaceId;
      asOf: number;
      horizonDays: number;
      latestActiveJournalAt: number | null;
    }
  | { kind: 'unchanged' }
  | {
      kind: 'refreshing';
      defaultCurrencyCode: string;
      workplaceId: WorkplaceId;
      asOf: number;
      horizonDays: number;
    }
  | { kind: 'failed'; defaultCurrencyCode: string; error: unknown }
  | { kind: 'ready'; snapshot: SafeToSpendInputSnapshot };

type LedgerReactiveBundle = {
  assets: Account[];
  liabilities: Account[];
  budgets: Budget[];
  plannedPayments: PlannedPayment[];
  allAccounts: Account[];
  plannedJournals: Journal[];
  safeToSpendDays: number;
  defaultCurrencyCode: string;
  workplaceId: WorkplaceId;
  dateBasis: ForecastDateBasis;
  ledgerStamp: ActiveJournalLedgerStamp;
  activeCount: number;
};

export type SafeToSpendReuseGate = {
  key: string | null;
  startOfToday: number | null;
  horizonDays: number | null;
};

function updatedAtMs(value: Date | number | null | undefined): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function revision(rows: readonly { updatedAt?: Date | number | null }[]): string {
  let max = 0;
  for (const row of rows) {
    const at = updatedAtMs(row.updatedAt);
    if (at > max) max = at;
  }
  return `${rows.length}:${max}`;
}

/**
 * Identity of a same-day calculation. The latest journal date is the tag; the
 * revision stamps catch an edit that does not move that date. Foreign-currency
 * books return null so a spot-rate update still runs the full pass.
 */
function calculationReuseKey(input: {
  startOfToday: number;
  horizonDays: number;
  currency: string;
  latestActiveJournalAt: number | null;
  activeCount: number;
  journalMetaRevision: string;
  accounts: readonly { updatedAt?: Date | number | null }[];
  budgets: readonly { updatedAt?: Date | number | null }[];
  plannedPayments: readonly { updatedAt?: Date | number | null }[];
  plannedJournals: readonly { updatedAt?: Date | number | null }[];
  liquidAccounts: readonly { currencyCode?: string | null }[];
}): string | null {
  if (
    input.liquidAccounts.some(
      account => account.currencyCode != null && account.currencyCode !== input.currency,
    )
  ) {
    return null;
  }
  return [
    input.startOfToday,
    input.horizonDays,
    input.currency,
    input.latestActiveJournalAt ?? '',
    input.activeCount,
    input.journalMetaRevision,
    revision(input.accounts),
    revision(input.budgets),
    revision(input.plannedPayments),
    revision(input.plannedJournals),
  ].join('|');
}

function mapLedgerBundle(bundle: LedgerReactiveBundle): LedgerReactiveBundle & {
  liquidAssets: Account[];
  liquidLiabilities: Account[];
  liquidAssetIds: AccountId[];
  parentIds: Set<AccountId>;
} {
  const { assets, liabilities, allAccounts } = bundle;
  const parentIds = new Set<AccountId>(
    allAccounts.map(a => a.parentAccountId).filter((id): id is AccountId => Boolean(id)),
  );
  const liquidAssets = assets.filter(
    a => isLiquidAssetSubtype(a.accountSubtype) && !parentIds.has(a.id),
  );
  const liquidLiabilities = liabilities.filter(
    l => l.accountType === AccountType.LIABILITY && !parentIds.has(l.id),
  );
  const liquidAssetIds = liquidAssets.map(a => a.id);
  return {
    ...bundle,
    liquidAssets,
    liquidLiabilities,
    liquidAssetIds,
    parentIds,
  };
}

/**
 * Observes reactive ledger sources, debounces, and assembles the typed input snapshot
 * (FX warm, balances, budget usage, history deltas).
 */
export function observeSafeToSpendInputSnapshot(
  workplaceId: WorkplaceId,
  defaultCurrencyCode: string,
  dateBasisSource?: Observable<ForecastDateBasis>,
  reuse: SafeToSpendReuseGate = { key: null, startOfToday: null, horizonDays: null },
): Observable<SafeToSpendInputOutcome> {
  let hasObservedBasis = dateBasisSource !== undefined;
  return combineLatest([
    preferences.sts.observeForWorkplace(workplaceId),
    dateBasisSource ?? observeForecastDateBasis(),
  ]).pipe(
    switchMap(([safeToSpendDays, dateBasis]) => {
      const now = dayjs(dateBasis.asOf);
      const startOfToday = now.startOf('day');
      const refreshing: SafeToSpendInputOutcome = {
        kind: 'refreshing',
        defaultCurrencyCode,
        workplaceId,
        asOf: dateBasis.asOf,
        horizonDays: safeToSpendDays,
      };
      const dayOrHorizonMoved =
        reuse.startOfToday !== dateBasis.startOfToday || reuse.horizonDays !== safeToSpendDays;
      const invalidation$ =
        hasObservedBasis && (reuse.key === null || dayOrHorizonMoved) ? of(refreshing) : EMPTY;
      hasObservedBasis = true;
      // Only the first bundle after a same-day restart can reuse. A later ledger
      // emission, even hours afterward, still acquires a fresh cutoff.
      let allowReuse = reuse.key !== null && !dayOrHorizonMoved;
      return merge(
        invalidation$,
        combineLatest([
          observeWorkplaceAccounts(workplaceId),
          budgetRepository.observeAllActive(workplaceId),
          plannedPaymentRepository.observeActive(workplaceId),
          journalObserveQueries.observePlannedInRange(
            workplaceId,
            startOfToday.subtract(safeToSpendDays, 'day').valueOf(),
            startOfToday.add(safeToSpendDays, 'day').endOf('day').valueOf(),
          ),
          observeWorkplaceActiveTransactionCount(workplaceId),
          observeWorkplaceActiveJournalLedgerStamp(workplaceId),
        ] as [
          Observable<Account[]>,
          Observable<Budget[]>,
          Observable<PlannedPayment[]>,
          Observable<Journal[]>,
          Observable<number>,
          Observable<ActiveJournalLedgerStamp>,
        ]).pipe(
          firstFastDebounce(Animation.observeDebounce),
          map(
            ([
              allAccounts,
              budgets,
              plannedPayments,
              plannedJournals,
              activeCount,
              ledgerStamp,
            ]) => {
              const assets = allAccounts.filter(a => a.accountType === AccountType.ASSET);
              const liabilities = allAccounts.filter(a => a.accountType === AccountType.LIABILITY);
              return {
                assets,
                liabilities,
                budgets,
                plannedPayments,
                allAccounts,
                plannedJournals,
                safeToSpendDays,
                defaultCurrencyCode,
                workplaceId,
                dateBasis,
                ledgerStamp,
                activeCount,
              };
            },
          ),
          map(bundle => {
            const reuseThis = allowReuse;
            allowReuse = false;
            return { kind: 'bundle' as const, bundle, reuseThis };
          }),
          // Only ledger emissions reset the retry count, so a persistently failing source settles
          // on `failed` until the next date-basis or horizon change resubscribes it.
          retry({ count: 2, delay: 100, resetOnSuccess: true }),
          catchError(error => of({ kind: 'failed' as const, defaultCurrencyCode, error })),
        ),
      );
    }),
    switchMap(emission => {
      if (emission.kind === 'refreshing' || emission.kind === 'failed') return of(emission);
      const bundle = emission.bundle;
      const mapped = mapLedgerBundle(bundle);
      // A ledger emission can happen hours after the basis timer (for example, a
      // transaction posted at noon after a 9am foreground). Capture a fresh instant
      // for this acquisition and share it across balances, budget usage and simulation.
      const asOf = Date.now();
      const now = dayjs(asOf);
      const startOfToday = now.startOf('day');
      const lookbackDate = startOfToday.subtract(mapped.safeToSpendDays, 'day').valueOf();
      const taggedJournalAt = mapped.ledgerStamp.latestActiveJournalAt;
      const reuseKey = calculationReuseKey({
        startOfToday: startOfToday.valueOf(),
        horizonDays: mapped.safeToSpendDays,
        currency: mapped.defaultCurrencyCode,
        latestActiveJournalAt: taggedJournalAt,
        activeCount: mapped.activeCount,
        journalMetaRevision: mapped.ledgerStamp.metaRevision,
        accounts: mapped.allAccounts,
        budgets: mapped.budgets,
        plannedPayments: mapped.plannedPayments,
        plannedJournals: mapped.plannedJournals,
        liquidAccounts: [...mapped.liquidAssets, ...mapped.liquidLiabilities],
      });
      if (mapped.liquidAssets.length === 0) {
        return of({
          kind: 'empty' as const,
          defaultCurrencyCode: mapped.defaultCurrencyCode,
          workplaceId,
          asOf,
          horizonDays: mapped.safeToSpendDays,
          latestActiveJournalAt: taggedJournalAt,
        });
      }
      if (emission.reuseThis && reuseKey !== null && reuse.key === reuseKey) {
        return of({ kind: 'unchanged' as const });
      }
      const acquisitionStart = performance.now();

      const history$ = from(
        transactionQueryRepository.findByAccountsAndDateRange(
          workplaceId,
          mapped.liquidAssetIds,
          lookbackDate,
          startOfToday.valueOf() + AppConfig.time.msPerDay,
        ),
      );

      const freshness$ = from(
        (async () => {
          const evidence = await findLatestAccountEvidence(
            workplaceId,
            mapped.liquidAssetIds,
            asOf,
          );
          if (evidence !== null)
            return accountFreshnessFromEvidence(mapped.liquidAssets, evidence, asOf);
          const [transactions, statusMeta] = await Promise.all([
            transactionQueryRepository.findByAccountsAndDateRange(
              workplaceId,
              mapped.liquidAssetIds,
              0,
              asOf,
            ),
            mapped.ledgerStamp.fallbackJournals ??
              journalObserveQueries.fetchStatusMeta(workplaceId),
          ]);
          return spendableAccountFreshness(mapped.liquidAssets, transactions, statusMeta, asOf);
        })(),
      );

      const budgetUsage$ = budgetReadService.observeActiveBudgetUsages(
        workplaceId,
        asOf,
        mapped.budgets,
      );

      const spotRateUpdates$ = exchangeRateService.observeSpotRateUpdates().pipe(startWith(''));
      return combineLatest([budgetUsage$, history$, spotRateUpdates$, freshness$]).pipe(
        switchMap(async ([usages, transactions, , freshness]) => {
          const uniqueBaseCurrencies = new Set<string>();

          for (const a of mapped.liquidAssets) {
            if (a.currencyCode && a.currencyCode !== mapped.defaultCurrencyCode) {
              uniqueBaseCurrencies.add(a.currencyCode);
            }
          }
          for (const l of mapped.liquidLiabilities) {
            if (l.currencyCode && l.currencyCode !== mapped.defaultCurrencyCode) {
              uniqueBaseCurrencies.add(l.currencyCode);
            }
          }
          for (const b of mapped.budgets) {
            if (b.currencyCode && b.currencyCode !== mapped.defaultCurrencyCode) {
              uniqueBaseCurrencies.add(b.currencyCode);
            }
          }

          // Native balances and journal context do not depend on the FX response.
          // Wait for all three before converting amounts at the current rates.
          const ratesReady = Promise.all(
            Array.from(uniqueBaseCurrencies).map(base =>
              exchangeRateService.fetchRatesForBase(base).catch(() => ({})),
            ),
          );

          const journalIds = [...new Set(transactions.map(transaction => transaction.journalId))];
          const [allBalances, journals] = await Promise.all([
            balanceReadService.getLeafBalances(workplaceId, asOf, [
              ...mapped.liquidAssetIds,
              ...mapped.liquidLiabilities.map(l => l.id),
            ]),
            journalIds.length ? journalQueryRepository.findByIds(workplaceId, journalIds) : [],
            ratesReady,
          ]);
          const balancesMapByAccountId = new Map(allBalances.map(b => [b.accountId, b.balance]));
          const accountById = new Map(mapped.liquidAssets.map(account => [account.id, account]));
          const journalById = new Map(journals.map(journal => [journal.id, journal]));
          const activityDays = new Map<string, Set<number>>();
          const rawDeltas: DailyDelta[] = [];
          const unvaluedStartingBalances: UnvaluedStartingBalance[] = [];
          let hasUnvaluedEntries = false;
          let hasUnvaluedStartingBalances = false;

          for (const transaction of transactions) {
            const account = accountById.get(transaction.accountId);
            const journal = journalById.get(transaction.journalId);
            if (!account || !journal) {
              hasUnvaluedEntries = true;
              logger.warn('[SafeToSpendInputAcquisition] Skipping history line without context', {
                transactionId: transaction.id,
                journalId: transaction.journalId,
              });
              continue;
            }
            if (
              isActiveJournalStatus(journal.status) &&
              journal.journalDate <= asOf &&
              transaction.transactionDate <= asOf
            ) {
              const days = activityDays.get(account.id) ?? new Set<number>();
              days.add(dayjs(journal.journalDate).startOf('day').valueOf());
              activityDays.set(account.id, days);
            }
            rawDeltas.push({
              dayStart: dayjs(transaction.transactionDate).startOf('day').valueOf(),
              currencyCode: transaction.currencyCode,
              accountType: account.accountType,
              delta: effect(account.accountType, transaction.transactionType).delta(
                transaction.amount,
              ),
              journalCurrencyCode: journal.currencyCode,
              journalDate: journal.journalDate,
              exchangeRate: transaction.exchangeRate,
            });
          }

          const startingBalances = new Map<AccountId, number>();
          const convertedAssetBalances = await Promise.all(
            mapped.liquidAssets.map(async account => {
              const balance = balancesMapByAccountId.get(account.id) || 0;
              startingBalances.set(account.id, balance);

              const fromCurrency = account.currencyCode || mapped.defaultCurrencyCode;
              if (balance === 0 || fromCurrency === mapped.defaultCurrencyCode) return balance;

              const converted = await convertAmount({
                amount: balance,
                fromCurrency,
                toCurrency: mapped.defaultCurrencyCode,
                mode: 'spot',
                precision: getCurrencyPrecision(mapped.defaultCurrencyCode),
              });
              if (!converted.ok) {
                hasUnvaluedEntries = true;
                hasUnvaluedStartingBalances = true;
                unvaluedStartingBalances.push({
                  accountId: account.id,
                  accountName: account.name,
                  amount: balance,
                  fromCurrency,
                  toCurrency: mapped.defaultCurrencyCode,
                });
                logger.warn('[SafeToSpendInputAcquisition] Liquid asset spot rate unavailable', {
                  accountId: account.id,
                  fromCurrency,
                  toCurrency: mapped.defaultCurrencyCode,
                });
                return null;
              }
              return converted.amount;
            }),
          );
          const totalLiquidAssetsAmount = roundToPrecision(
            convertedAssetBalances.reduce<number>((total, balance) => total + (balance ?? 0), 0),
            getCurrencyPrecision(mapped.defaultCurrencyCode),
          );

          const liabilityAccountBalances = mapped.liquidLiabilities.map(l => {
            // An overpaid liability (negative balance) is cleared to zero: it is not a credit
            // against other liabilities.
            const balance = Math.max(0, balancesMapByAccountId.get(l.id) || 0);
            return { account: l, balance };
          });

          const snapshot: SafeToSpendInputSnapshot = {
            workplaceId: mapped.workplaceId,
            defaultCurrencyCode: mapped.defaultCurrencyCode,
            safeToSpendDays: mapped.safeToSpendDays,
            allAccounts: mapped.allAccounts,
            liquidAssets: mapped.liquidAssets,
            liquidLiabilities: mapped.liquidLiabilities,
            liquidAssetIds: mapped.liquidAssetIds,
            budgets: mapped.budgets,
            plannedPayments: mapped.plannedPayments,
            plannedJournals: mapped.plannedJournals,
            usages,
            rawDeltas,
            hasUnvaluedEntries,
            hasUnvaluedStartingBalances,
            unvaluedStartingBalances,
            startingBalances,
            totalLiquidAssetsAmount,
            liabilityAccountBalances,
            startOfToday,
            lookbackDate,
            asOf,
            latestActiveJournalAt: taggedJournalAt,
            accountFreshness: freshness.flatMap((item, index) => {
              const account = mapped.liquidAssets[index];
              if (account.archivedAt) return [];
              return [
                {
                  ...item,
                  recordedBalance: balancesMapByAccountId.get(account.id) ?? 0,
                  forecastBalance: convertedAssetBalances[index],
                  reviewAfterDays: reviewIntervalDays(
                    account.accountSubtype,
                    activityDays.get(account.id),
                  ),
                  currencyCode: account.currencyCode || mapped.defaultCurrencyCode,
                },
              ];
            }),
            reuseKey,
          };

          logger.metric(
            'SafeToSpend.InputAcquisition',
            Math.max(0, Math.round(performance.now() - acquisitionStart)),
          );
          return { kind: 'ready' as const, snapshot };
        }),
        catchError(error =>
          of({ kind: 'failed' as const, defaultCurrencyCode: mapped.defaultCurrencyCode, error }),
        ),
      );
    }),
  );
}
