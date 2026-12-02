import {
  CopyToneIds,
  DEFAULT_COPY_TONE_ID,
  setActiveCopyTone,
} from '@/src/constants/copy/copyTone';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import {
  getAccountCarouselKinds,
  getAccountKind,
  getAccountKinds,
  getAccountTypeDescription,
  getCategoryKinds,
  getDefaultAccountKind,
  resolveAccountKindPresentation,
  suggestAccountKind,
} from '../accountKinds';

describe('account kind definitions', () => {
  afterEach(() => {
    setActiveCopyTone(DEFAULT_COPY_TONE_ID);
  });

  it('lists the six kinds in carousel order with the bank default', () => {
    const accountKinds = getAccountKinds();
    expect(accountKinds.map(({ key }) => key)).toEqual([
      'cash',
      'wallet',
      'bank',
      'savings',
      'credit_card',
      'loan',
    ]);
    expect(getDefaultAccountKind().key).toBe('bank');
    expect(
      accountKinds
        .filter(kind => kind.type === AccountType.ASSET)
        .every(kind => kind.caption === 'Money you have'),
    ).toBe(true);
    expect(
      accountKinds
        .filter(kind => kind.type === AccountType.LIABILITY)
        .every(kind => kind.caption === 'Money you owe'),
    ).toBe(true);
  });

  it('evaluates kind labels and captions dynamically against the active copy tone', () => {
    expect(getAccountTypeDescription(AccountType.EQUITY)).toBe('Starting & adjustments');

    setActiveCopyTone(CopyToneIds.MINIMAL);
    expect(getAccountTypeDescription(AccountType.EQUITY)).toBe('Starting');
    expect(getAccountKind(AccountType.EQUITY, AccountSubtype.OPENING_BALANCE)?.caption).toBe(
      'Starting',
    );

    setActiveCopyTone(CopyToneIds.CLASSIC);
    expect(getAccountKinds().find(kind => kind.key === 'bank')?.caption).toBe('Money you have');
    expect(getCategoryKinds().find(kind => kind.type === AccountType.EXPENSE)?.caption).toBe(
      'Expense category',
    );
  });

  it('uses the requested tone for subtype labels as well as captions', () => {
    setActiveCopyTone(CopyToneIds.FRIENDLY);
    const kind = getAccountKind(
      AccountType.EQUITY,
      AccountSubtype.OPENING_BALANCE,
      CopyToneIds.CLASSIC,
    );
    expect(kind?.label).toBe('Opening Balance');
    expect(kind?.caption).toBe('Starting balances and adjustments');
  });
});

describe('suggestAccountKind', () => {
  it.each([
    ['Card', AccountType.LIABILITY, AccountSubtype.CREDIT_CARD],
    ['credit account', AccountType.LIABILITY, AccountSubtype.CREDIT_CARD],
    ['Loan', AccountType.LIABILITY, AccountSubtype.LOAN],
    ['EMI', AccountType.LIABILITY, AccountSubtype.LOAN],
    ['Mortgage', AccountType.LIABILITY, AccountSubtype.MORTGAGE],
    ['Savings', AccountType.ASSET, AccountSubtype.BANK_SAVINGS],
    ['FD', AccountType.ASSET, AccountSubtype.FIXED_DEPOSIT],
    ['deposit', AccountType.ASSET, AccountSubtype.FIXED_DEPOSIT],
    ['Cash', AccountType.ASSET, AccountSubtype.CASH],
    ['Wallet', AccountType.ASSET, AccountSubtype.WALLET],
    ['Paytm', AccountType.ASSET, AccountSubtype.WALLET],
    ['UPI', AccountType.ASSET, AccountSubtype.WALLET],
    ['PhonePe', AccountType.ASSET, AccountSubtype.WALLET],
    ['GPay', AccountType.ASSET, AccountSubtype.WALLET],
  ])('maps %s', (name, type, subtype) => {
    expect(suggestAccountKind(name)).toEqual({ type, subtype });
  });

  it('matches whole words without case sensitivity', () => {
    expect(suggestAccountKind('My CREDIT card')).toEqual({
      type: AccountType.LIABILITY,
      subtype: AccountSubtype.CREDIT_CARD,
    });
    expect(suggestAccountKind('scarduino')).toBeNull();
    expect(suggestAccountKind('walletable')).toBeNull();
    expect(suggestAccountKind('ordinary account')).toBeNull();
  });

  it('returns null when suggestion matches the current kind', () => {
    expect(
      suggestAccountKind('Savings', {
        type: AccountType.ASSET,
        subtype: AccountSubtype.BANK_SAVINGS,
      }),
    ).toBeNull();
    expect(
      suggestAccountKind('Savings', { type: AccountType.ASSET, subtype: AccountSubtype.CASH }),
    ).toEqual({ type: AccountType.ASSET, subtype: AccountSubtype.BANK_SAVINGS });
  });
});

describe('account kind presentation', () => {
  it.each([
    [AccountType.ASSET, AccountSubtype.BANK_CHECKING, 'Add bank account'],
    [AccountType.LIABILITY, AccountSubtype.CREDIT_CARD, 'Add credit card'],
    [AccountType.LIABILITY, AccountSubtype.LOAN, 'Add loan'],
  ])('labels the %s/%s action', (type, subtype, expected) => {
    expect(resolveAccountKindPresentation(type, subtype, false).submitLabel).toBe(expected);
  });
  it('uses the edit label in edit mode', () =>
    expect(
      resolveAccountKindPresentation(AccountType.ASSET, AccountSubtype.CASH, true).submitLabel,
    ).toBe('Save Changes'));
});

describe('nonstandard carousel kinds', () => {
  it('places a selected asset after the asset group', () => {
    expect(
      getAccountCarouselKinds(AccountType.ASSET, AccountSubtype.FIXED_DEPOSIT).map(
        kind => kind.key,
      ),
    ).toEqual(['cash', 'wallet', 'bank', 'savings', 'asset_fixed_deposit', 'credit_card', 'loan']);
  });
  it('places a selected liability after the liability group without duplicates', () => {
    const kinds = getAccountCarouselKinds(AccountType.LIABILITY, AccountSubtype.MORTGAGE);
    expect(kinds.map(kind => kind.key)).toEqual([
      'cash',
      'wallet',
      'bank',
      'savings',
      'credit_card',
      'loan',
      'liability_mortgage',
    ]);
    expect(getAccountCarouselKinds(AccountType.LIABILITY, AccountSubtype.CREDIT_CARD)).toHaveLength(
      6,
    );
  });
  it('keeps the category carousel separate from financial accounts and equity', () => {
    const categoryKinds = getCategoryKinds();
    expect(getAccountCarouselKinds(AccountType.EXPENSE, AccountSubtype.FOOD)).toEqual(
      categoryKinds,
    );
    expect(getAccountCarouselKinds(AccountType.INCOME, AccountSubtype.SALARY)).toEqual(
      categoryKinds,
    );
    expect(
      categoryKinds.every(
        kind => kind.type === AccountType.EXPENSE || kind.type === AccountType.INCOME,
      ),
    ).toBe(true);
    expect(new Set(categoryKinds.map(kind => kind.key)).size).toBe(categoryKinds.length);
    expect(
      categoryKinds.filter(kind => kind.subtype === AccountSubtype.TAX).map(kind => kind.key),
    ).toEqual(['expense_tax', 'income_tax']);
    expect(getAccountCarouselKinds(AccountType.EQUITY, AccountSubtype.OPENING_BALANCE)[0].key).toBe(
      'equity_opening_balance',
    );
  });
  it('uses type-specific keys for the subtype shared by assets and liabilities', () => {
    expect(getAccountCarouselKinds(AccountType.ASSET, AccountSubtype.OTHER)[4].key).toBe(
      'asset_other',
    );
    expect(getAccountCarouselKinds(AccountType.LIABILITY, AccountSubtype.OTHER)[6].key).toBe(
      'liability_other',
    );
  });
});
