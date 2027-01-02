/* global jest, expect, test */
// Run in isolation using the command in journeys.md. Only synthetic data in the Jest adapter.
import { renderHook, act } from '@testing-library/react-native';
import { performance as clock } from 'node:perf_hooks';
import { firstValueFrom, of } from 'rxjs';
import { database } from '@/src/data/database/Database';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { useAccountPostingCounts } from '@/src/hooks/useAccounts';
import { usePeopleListViewModel } from '@/src/features/people/hooks/usePeopleListViewModel';
import { peopleReadService } from '@/src/services/people';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { reportsV2Engine } from '@/src/services/reports-v2/reportQueryEngine';
import { safeToSpendReadModel } from '@/src/services/simulation/SafeToSpendReadModel';
import { workplaceService } from '@/src/services/WorkplaceService';
import { AccountType, AccountSubtype, JournalStatus, TransactionType } from '@/src/types/enums';
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({ workplaceId: 'bench', defaultCurrencyCode: 'USD' }),
}));
jest.mock('@/src/contexts/PrivacyScope', () => ({ useEffectivePrivacyMode: () => false }));
jest.mock('@/src/hooks/useCopyTone', () => ({ useCopyTone: () => ({ copyTone: 'neutral' }) }));
const wp = 'bench';
async function seed(n) {
  await resetDatabase();
  const create = (table, fields) =>
    database.collections
      .get(table)
      .prepareCreate(r => Object.assign(r, { workplaceId: wp, ...fields }));
  const accounts = Array.from({ length: 30 }, (_, i) =>
    create('accounts', {
      name: 'Account ' + i,
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.CASH,
      currencyCode: 'USD',
    }),
  );
  const batch = [...accounts];
  for (const account of accounts) {
    const person = create('people', { name: account.name });
    batch.push(person, create('person_accounts', { accountId: account.id, personId: person.id }));
  }
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const j = create('journals', {
      status: JournalStatus.POSTED,
      currencyCode: 'USD',
      journalDate: now - i * 8640000,
      totalAmount: 10,
    });
    batch.push(
      j,
      ...[TransactionType.CREDIT, TransactionType.DEBIT].map((transactionType, k) =>
        create('transactions', {
          journalId: j.id,
          accountId: accounts[(i + k) % 30].id,
          runningBalance: 100,
          amount: 10,
          transactionType,
          currencyCode: 'USD',
          transactionDate: j.journalDate,
        }),
      ),
    );
  }
  await database.write(() => database.batch(batch));
  return accounts;
}
async function measureHook(hook, ready) {
  const t = clock.now();
  const view = renderHook(hook);
  try {
    while (!ready(view.result.current) && clock.now() - t < 20000)
      await act(async () => {
        await new Promise(r => setTimeout(r, 5));
      });
    expect(ready(view.result.current)).toBe(true);
    return Math.round(clock.now() - t);
  } finally {
    view.unmount();
  }
}
test.each([100, 1000, 5000])(
  'journeys with %i journals',
  async n => {
    const accounts = await seed(n);
    const list = jest.spyOn(peopleReadService, 'listPeopleWithBalances');
    jest.spyOn(workplaceService, 'observeCurrency').mockReturnValue(of('USD'));
    jest.spyOn(workplaceService, 'getCurrency').mockResolvedValue('USD');
    try {
      for (let run = 0; run < 4; run++) {
        const times = { n, run };
        list.mockClear();
        times.people = await measureHook(
          () => usePeopleListViewModel(),
          v => !v.isLoading && v.people.length === 30,
        );
        times.peopleReads = list.mock.calls.length;
        expect(times.peopleReads).toBe(1);
        reactiveDataService.clearCache();
        times.parents = await measureHook(
          () => useAccountPostingCounts(wp, accounts),
          v =>
            v.balancesByAccountId.size === 30 &&
            v.balancesByAccountId.get(accounts[0].id).directTransactionCount > 0,
        );
        reactiveDataService.clearCache();
        let t = clock.now();
        const [forecast, items] = await Promise.all([
          firstValueFrom(safeToSpendReadModel.forWorkplace(wp).watch()),
          firstValueFrom(reactiveDataService.observeOptimizedAccountList('USD', wp)),
        ]);
        times.dashboardAndAccounts = Math.round(clock.now() - t);
        expect(forecast.quality).toBe('ready');
        expect(items.wealthSummary.netWorth).toBe(3000);
        t = clock.now();
        const details = await firstValueFrom(
          reactiveDataService.observeAccountDashboard(accounts[0].id, 'USD', wp),
        );
        times.detail = Math.round(clock.now() - t);
        expect(details.balance.balance).toBe(100);
        t = clock.now();
        const endDate = Date.now();
        const report = await reportsV2Engine.run({
          workplaceId: wp,
          period: { startDate: endDate - 30 * 86400000, endDate, timeZone: 'UTC' },
          targetCurrency: 'USD',
          basis: 'ACTUAL',
          comparison: 'NONE',
          granularity: 'AUTO',
          sections: ['overview'],
        });
        times.report = Math.round(clock.now() - t);
        expect(report.sections.length).toBeGreaterThan(0);
        console.log('JOURNEY', JSON.stringify(times));
        reactiveDataService.clearCache();
      }
    } finally {
      jest.restoreAllMocks();
      reactiveDataService.clearCache();
    }
  },
  90000,
);
