import { accountsDueForReview, reviewIntervalDays } from '@/src/services/simulation/booksFreshness';
import { AccountSubtype } from '@/src/types/enums';
import { safeToSpendAmountTone, safeToSpendNotices } from '../safeToSpendNotices';
import dayjs from 'dayjs';

const now = dayjs('2026-12-29').valueOf();
const ago = (days: number) => dayjs(now).subtract(days, 'day').valueOf();
const account = {
  accountName: 'Wallet',
  accountId: 'a',
  latestEvidenceAt: ago(10),
  recordedBalance: 500,
  forecastBalance: 9,
  reviewAfterDays: 7,
};
const input = {
  now,
  quality: 'ready' as const,
  safeToSpend: 100,
  isOverCommitted: false,
  isPositiveSafeToSpend: true,
  incomplete: false,
  accountFreshness: [account],
};

it('allows longer gaps for infrequent activity and reserves', () => {
  const daily = new Set([ago(2), ago(1), now]);
  expect(reviewIntervalDays(AccountSubtype.CASH, daily)).toBe(7);
  expect(reviewIntervalDays(AccountSubtype.CASH, new Set([ago(20), ago(10), now]))).toBe(30);
  expect(reviewIntervalDays(AccountSubtype.CASH, undefined)).toBe(30);
  expect(reviewIntervalDays(AccountSubtype.BANK_SAVINGS, daily)).toBe(30);
  expect(reviewIntervalDays(AccountSubtype.EMERGENCY_FUND, undefined)).toBe(60);
});

it('skips empty balances, recent checks and quiet accounts', () => {
  expect(
    accountsDueForReview(
      [
        { ...account, recordedBalance: 0, latestEvidenceAt: null },
        { ...account, latestEvidenceAt: ago(6) },
        { ...account, reviewAfterDays: 30 },
      ],
      now,
    ),
  ).toEqual([]);
});

it('keeps small balances in review details and compares combined forecast currency values', () => {
  expect(accountsDueForReview([account], now)).toEqual([account]);
  expect(safeToSpendAmountTone(input)).toBe('available');
  expect(safeToSpendNotices(input)).toEqual([]);
  const combined = {
    ...input,
    accountFreshness: [account, { ...account, accountId: 'b', forecastBalance: 1 }],
  };
  expect(safeToSpendAmountTone(combined)).toBe('uncertain');
  expect(safeToSpendNotices(combined)).toHaveLength(1);
  expect(safeToSpendAmountTone({ ...combined, isOverCommitted: true })).toBe('shortfall');
});
