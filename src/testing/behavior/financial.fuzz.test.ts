import { getJournalComposerTotals } from '@/src/services/accounting/JournalCalculator';
import { TransactionType } from '@/src/types/enums';
import { explore } from './explore';

it('balances split transfers across changing FX rates and rejects one minor unit of drift', async () => {
  await explore(
    (pick, step, rng) =>
      step === 0
        ? { kind: 'transfer', currency: 'USD', rate: 1.25, units: 5878, extra: 585 }
        : {
            kind: step % 2 ? 'rejectDrift' : 'transfer',
            currency: pick(['USD', 'JPY'] as const),
            rate: pick([0.25, 0.5, 1.25, 2, 8]),
            units: rng.int(401, 10000),
            extra: rng.int(1, 999),
          },
    ({ kind, currency, rate, units, extra }) => {
      const scale = currency === 'JPY' ? 1 : 100;
      // Integer arithmetic is independent of the app's decimal conversion.
      const converted = Math.floor((units * rate * scale + 50) / 100);
      const drift = kind === 'rejectDrift' ? 1 : 0;
      const totals = getJournalComposerTotals(
        [
          { type: TransactionType.CREDIT, amount: (converted + extra + drift) / scale },
          {
            type: TransactionType.DEBIT,
            amount: units / 100,
            accountCurrency: 'EUR',
            exchangeRate: rate,
          },
          { type: TransactionType.DEBIT, amount: extra / scale },
        ],
        currency,
      );
      expect(totals.isBalanced).toBe(!drift);
      expect(totals.remaining).toBeCloseTo(drift / scale, 8);
    },
  );
});
