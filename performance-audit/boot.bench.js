/* global jest, expect, test */
// Run separately from CI. Synthetic data only, using the Jest Loki and MMKV adapters.
import { performance as clock } from 'node:perf_hooks';
import { firstValueFrom, of } from 'rxjs';
import { database } from '@/src/data/database/Database';
import { logger } from '@/src/services/observability/logger';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { storage } from '@/src/data/storage/storage';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import {
  LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY,
  WORKPLACE_PREFERENCES_KEY_PREFIX,
} from '@/src/services/preferences/workplaceTypes';
import { workplaceService } from '@/src/services/WorkplaceService';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { safeToSpendReadModel } from '@/src/services/simulation/SafeToSpendReadModel';
import { AccountType, AccountSubtype, JournalStatus, TransactionType } from '@/src/types/enums';

const elapsed = start => +(clock.now() - start).toFixed(2);

test.each([
  [1, 0],
  [10, 0],
  [10, 500],
])('repeat hydration of %i workplaces with %i defaults each', async (count, defaults) => {
  await resetDatabase();
  storage.set(LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY, 'complete');
  const settingsJson = JSON.stringify({
    safeToSpendDays: 30,
    captureDescriptionDefaults: Object.fromEntries(
      Array.from({ length: defaults }, (_, i) => ['shop' + i, 'example ' + i]),
    ),
  });
  const rows = Array.from({ length: count }, (_, i) =>
    database.get('workplaces').prepareCreate(row => {
      row.name = 'Space ' + i;
      row.defaultCurrencyCode = 'USD';
      row.settingsJson = settingsJson;
    }),
  );
  await database.write(() => database.batch(rows));
  for (let run = 0; run <= 6; run++) {
    storage.set.mockClear();
    const start = clock.now();
    await workplaceSettingsRepository.hydratePreferencesStore();
    const hydrate = elapsed(start);
    const workplaces = await firstValueFrom(workplaceService.observeAllWorkplaces());
    const total = elapsed(start);
    expect(workplaces).toHaveLength(count);
    const writes = storage.set.mock.calls.filter(([key]) =>
      key.startsWith(WORKPLACE_PREFERENCES_KEY_PREFIX),
    );
    console.log(
      'HYDRATE',
      JSON.stringify({
        count,
        defaults,
        run,
        hydrate,
        total,
        writes: writes.length,
        bytes: writes.reduce((sum, [, v]) => sum + v.length, 0),
      }),
    );
  }
});

test.each([100, 1000, 5000])(
  'first ready forecast with %i journals',
  async n => {
    await resetDatabase();
    const wp = 'boot';
    const create = (table, fields) =>
      database.get(table).prepareCreate(r => Object.assign(r, { workplaceId: wp, ...fields }));
    const accounts = Array.from({ length: 30 }, (_, i) =>
      create('accounts', {
        name: 'Account ' + i,
        accountType: AccountType.ASSET,
        accountSubtype: AccountSubtype.CASH,
        currencyCode: 'USD',
      }),
    );
    const batch = [...accounts];
    const now = Date.now();
    for (let i = 0; i < n; i++) {
      const journal = create('journals', {
        status: JournalStatus.POSTED,
        currencyCode: 'USD',
        journalDate: now - i * 8640000,
        totalAmount: 10,
      });
      batch.push(
        journal,
        ...[TransactionType.CREDIT, TransactionType.DEBIT].map((transactionType, k) =>
          create('transactions', {
            journalId: journal.id,
            accountId: accounts[(i + k) % accounts.length].id,
            runningBalance: 100,
            amount: 10,
            transactionType,
            currencyCode: 'USD',
            transactionDate: journal.journalDate,
          }),
        ),
      );
    }
    await database.write(() => database.batch(batch));
    const currency = jest.spyOn(workplaceService, 'observeCurrency').mockReturnValue(of('USD'));
    // Jest formats console stacks on every warning, including the expected Loki SQL fallback.
    const logs = ['metric', 'info', 'warn', 'debug'].map(name =>
      jest.spyOn(logger, name).mockImplementation(() => {}),
    );
    const clear = () => reactiveDataService.clearCache();
    try {
      for (let run = 0; run <= 6; run++) {
        for (const concurrent of run % 2 ? [true, false] : [false, true]) {
          clear();
          logger.metric.mockClear();
          const start = clock.now();
          const forecast = firstValueFrom(safeToSpendReadModel.forWorkplace(wp).watch()).then(
            data => ({ data, ms: elapsed(start) }),
          );
          const accountsRead = concurrent
            ? firstValueFrom(reactiveDataService.observeOptimizedAccountList('USD', wp))
            : null;
          const [result, items] = await Promise.all([forecast, accountsRead]);
          const total = elapsed(start);
          expect(result.data.quality).toBe('ready');
          if (concurrent) expect(items.wealthSummary.netWorth).toBe(3000);
          const projection = logger.metric.mock.calls.find(
            ([name]) => name === 'SafeToSpendReadModel.observeSafeToSpend',
          )?.[1];
          expect(projection).toEqual(expect.any(Number));
          console.log(
            'FORECAST',
            JSON.stringify({ n, run, concurrent, forecast: result.ms, projection, total }),
          );
        }
      }
    } finally {
      clear();
      for (const log of logs) log.mockRestore();
      currency.mockRestore();
    }
  },
  90000,
);
