import {
  buildSimpleCrossCurrencyLineUpdates,
  buildSimpleFormAccountSections,
  ensureSelectedAccountVisible,
  parseSimpleAmountInput,
  resolveSimpleHeroAmount,
} from '@/src/services/journal/simpleJournalHelpers';
import { resolveFxPair } from '@/src/domain/accounting/fxPair';
import { convertJournalCurrencyAmount } from '@/src/domain/accounting/journalFx';
import { hasNegativeAmountSign } from '@/src/domain/money/amountInput';
import { AccountType } from '@/src/types/enums';
import { EMPTY_ACCOUNT_ID } from '@/src/types/ids';

describe('simpleJournalHelpers cross-currency', () => {
  describe('parseSimpleAmountInput', () => {
    it('rejects pasted negative signs without converting them to positive amounts', () => {
      expect(hasNegativeAmountSign('-50')).toBe(true);
      expect(parseSimpleAmountInput('-50')).toBe(0);
      expect(parseSimpleAmountInput('50')).toBe(50);
      expect(parseSimpleAmountInput('')).toBe(0);
    });
  });

  describe('resolveSimpleHeroAmount', () => {
    it('keeps an empty source amount instead of filling from the destination', () => {
      expect(resolveSimpleHeroAmount('', '0.00')).toBe('');
      expect(resolveSimpleHeroAmount('50', '4797.73')).toBe('50');
      expect(resolveSimpleHeroAmount(undefined, '50')).toBe('50');
    });
  });

  it('keeps workplace-relative rates for two lines in the same foreign currency', () => {
    const updates = buildSimpleCrossCurrencyLineUpdates({
      isCrossCurrency: false,
      exchangeRate: 1,
      sourceBaseRate: 95.51,
      destBaseRate: 95.51,
      sourceCurrency: 'USD',
      destCurrency: 'USD',
      destPrecision: 2,
      baseCurrency: 'INR',
      amount: '5.99',
      convertedAmount: 5.99,
      sourceLine: { id: 'source' as any, exchangeRate: '', amount: '5.99' },
      destinationLine: { id: 'destination' as any, exchangeRate: '', amount: '5.99' },
    });

    expect(updates).toEqual({
      source: { exchangeRate: '95.510000' },
      destination: { exchangeRate: '95.510000' },
    });
  });

  it('restores the source amount when the destination returns to the same currency', () => {
    const updates = buildSimpleCrossCurrencyLineUpdates({
      isCrossCurrency: false,
      exchangeRate: 1,
      sourceBaseRate: 95.85,
      destBaseRate: 95.85,
      sourceCurrency: 'USD',
      destCurrency: 'USD',
      destPrecision: 2,
      baseCurrency: 'INR',
      amount: '6',
      convertedAmount: 6,
      sourceLine: { id: 'source' as any, exchangeRate: '95.850000', amount: '6' },
      destinationLine: { id: 'destination' as any, exchangeRate: '', amount: '575.08' },
    });

    expect(updates.destination).toEqual({ exchangeRate: '95.850000', amount: '6' });
  });

  const crossCurrencyInput = {
    isCrossCurrency: true,
    exchangeRate: 151.237,
    sourceBaseRate: 1,
    destBaseRate: 0.0066,
    sourceCurrency: 'USD',
    baseCurrency: 'USD',
    amount: '10.00',
    convertedAmount: 1512.37,
    sourceLine: { id: 'source' as any, exchangeRate: '', amount: '10.00' },
    destinationLine: { id: 'destination' as any, exchangeRate: '', amount: '' },
  };

  it.each([
    ['USD', 'IDR', 100, 1790000],
    ['IDR', 'USD', 1790000, 100],
  ] as const)(
    'balances %s to %s in INR without changing native amounts',
    (sourceCurrency, destCurrency, sourceAmount, destinationAmount) => {
      const rates = { USD: 89.8217, IDR: 8982.17 / 1790000 };
      const input = {
        sourceCurrency,
        destCurrency,
        sourceAmount,
        destPrecision: 2,
        baseCurrency: 'INR',
      };
      const pair = resolveFxPair({
        ...input,
        saved: { sourceRate: rates[sourceCurrency], destRate: rates[destCurrency] },
      });
      const amount = String(sourceAmount);
      const updates = buildSimpleCrossCurrencyLineUpdates({
        ...crossCurrencyInput,
        ...input,
        amount,
        sourceLine: { ...crossCurrencyInput.sourceLine, amount },
        exchangeRate: pair.pairRate,
        sourceBaseRate: pair.sourceBaseRate,
        destBaseRate: pair.destBaseRate,
        convertedAmount: pair.convertedAmount!,
      });

      expect(updates.source.amount).toBeUndefined();
      expect(updates.destination.amount).toBe(destinationAmount.toFixed(2));
      const inPaise = (nativeAmount: number, rate?: string) =>
        convertJournalCurrencyAmount({
          nativeAmount,
          nativePrecision: 2,
          exchangeRate: Number(rate),
          journalPrecision: 2,
        }).journalAmountMinorUnits;
      expect(inPaise(sourceAmount, updates.source.exchangeRate)).toBe(898217);
      expect(inPaise(destinationAmount, updates.destination.exchangeRate)).toBe(898217);
    },
  );

  it('formats the converted amount with the supplied destination precision', () => {
    expect(
      buildSimpleCrossCurrencyLineUpdates({
        ...crossCurrencyInput,
        destCurrency: 'JPY',
        destPrecision: 0,
      }).destination?.amount,
    ).toBe('1512');
    expect(
      buildSimpleCrossCurrencyLineUpdates({
        ...crossCurrencyInput,
        destCurrency: 'JPY',
        destPrecision: 3,
      }).destination?.amount,
    ).toBe('1512.370');
  });
});

describe('ensureSelectedAccountVisible', () => {
  const pool = [
    { id: 'cash', name: 'Cash', accountType: AccountType.ASSET },
    { id: 'bank', name: 'Bank', accountType: AccountType.ASSET },
    { id: 'equity', name: 'Equity', accountType: AccountType.EQUITY },
  ] as any[];

  it('prepends the selected account when it is missing from the section list', () => {
    expect(
      ensureSelectedAccountVisible(
        [{ id: 'bank', name: 'Bank', accountType: AccountType.ASSET } as any],
        'equity' as any,
        pool,
      ).map(account => account.id),
    ).toEqual(['equity', 'bank']);
  });

  it('returns the section unchanged when nothing is selected', () => {
    const section = [{ id: 'bank', name: 'Bank', accountType: AccountType.ASSET } as any];
    expect(ensureSelectedAccountVisible(section, EMPTY_ACCOUNT_ID, pool)).toBe(section);
  });
});

describe('buildSimpleFormAccountSections person legs', () => {
  it('surfaces person Shared income accounts on expense source without exposing regular income', () => {
    const cash = { id: 'cash', name: 'Cash', accountType: AccountType.ASSET } as any;
    const food = { id: 'food', name: 'Food', accountType: AccountType.EXPENSE } as any;
    const salary = { id: 'salary', name: 'Salary', accountType: AccountType.INCOME } as any;
    const personIncome = {
      id: 't-income',
      name: 'T (Income · USD)',
      accountType: AccountType.INCOME,
    } as any;
    const personLiability = {
      id: 't-payable',
      name: 'T (Payable · USD)',
      accountType: AccountType.LIABILITY,
    } as any;
    const personIds = new Set<any>([personIncome.id, personLiability.id]);
    const leafAccounts = [cash, food, salary, personIncome, personLiability];

    const sections = buildSimpleFormAccountSections('expense', {
      leafAccounts,
      accountPool: leafAccounts,
      sourceId: EMPTY_ACCOUNT_ID,
      destinationId: EMPTY_ACCOUNT_ID,
      personAccountIds: personIds,
    });

    const sourceSection = sections.find(section => section.role === 'source');
    expect(sourceSection?.accounts.map(account => account.id)).toEqual([
      'cash',
      't-payable',
      't-income',
    ]);
  });
});
