import { ACCOUNT_COLOR_PALETTE } from '@/src/constants/account-constants';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import type { CopyToneId } from '@/src/constants/copy/copyTone';
import { Icon, type IconName } from '@/src/types/domainIcons';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import {
  ACCOUNT_SUBTYPES_BY_TYPE,
  formatAccountSubtypeLabel,
  isAccountSubtype,
  isSubtypeAllowedForType,
} from '@/src/types/accountSubtype';
import { isLoanSubtype } from '@/src/domain/accounts/accountSubtypes';

export interface SuggestedAccountKind {
  type: AccountType;
  subtype: AccountSubtype;
}

export interface AccountKind extends SuggestedAccountKind {
  key: string;
  label: string;
  icon: IconName;
  caption: string;
  tone: 'asset' | 'liability' | 'income' | 'expense' | 'neutral';
}

export function getAccountKinds(copyTone?: CopyToneId): readonly AccountKind[] {
  const copy = getCopyCatalog(copyTone).accountForm;
  return [
    {
      key: 'cash',
      type: AccountType.ASSET,
      subtype: AccountSubtype.CASH,
      label: copy.kinds.cash,
      icon: Icon.Transaction,
      caption: copy.assetCaption,
      tone: 'asset',
    },
    {
      key: 'wallet',
      type: AccountType.ASSET,
      subtype: AccountSubtype.WALLET,
      label: copy.kinds.wallet,
      icon: Icon.Wallet,
      caption: copy.assetCaption,
      tone: 'asset',
    },
    {
      key: 'bank',
      type: AccountType.ASSET,
      subtype: AccountSubtype.BANK_CHECKING,
      label: copy.kinds.bank,
      icon: Icon.Bank,
      caption: copy.assetCaption,
      tone: 'asset',
    },
    {
      key: 'savings',
      type: AccountType.ASSET,
      subtype: AccountSubtype.BANK_SAVINGS,
      label: copy.kinds.savings,
      icon: Icon.Safe,
      caption: copy.assetCaption,
      tone: 'asset',
    },
    {
      key: 'credit_card',
      type: AccountType.LIABILITY,
      subtype: AccountSubtype.CREDIT_CARD,
      label: copy.kinds.creditCard,
      icon: Icon.CreditCard,
      caption: copy.liabilityCaption,
      tone: 'liability',
    },
    {
      key: 'loan',
      type: AccountType.LIABILITY,
      subtype: AccountSubtype.LOAN,
      label: copy.kinds.loan,
      icon: Icon.Bank,
      caption: copy.liabilityCaption,
      tone: 'liability',
    },
  ];
}

export function getDefaultAccountKind(copyTone?: CopyToneId): AccountKind {
  return getAccountKinds(copyTone)[2];
}
const ACCOUNT_SUBTYPE_PAIRS = Object.entries(ACCOUNT_SUBTYPES_BY_TYPE).flatMap(([type, subtypes]) =>
  subtypes.map(subtype => `${type}:${subtype}`),
);

const CATEGORY_ICONS: Partial<Record<AccountSubtype, IconName>> = {
  [AccountSubtype.FOOD]: Icon.Coffee,
  [AccountSubtype.HOUSING]: Icon.Home,
  [AccountSubtype.TRANSPORT]: Icon.Bus,
  [AccountSubtype.UTILITIES]: Icon.Zap,
  [AccountSubtype.HEALTHCARE]: Icon.Heart,
  [AccountSubtype.EDUCATION]: Icon.Document,
  [AccountSubtype.ENTERTAINMENT]: Icon.Film,
  [AccountSubtype.SHOPPING]: Icon.ShoppingBag,
  [AccountSubtype.SALARY]: Icon.Briefcase,
  [AccountSubtype.BUSINESS_INCOME]: Icon.Bank,
  [AccountSubtype.INTEREST_INCOME]: Icon.TrendingUp,
  [AccountSubtype.DIVIDEND_INCOME]: Icon.TrendingUp,
  [AccountSubtype.RENT_INCOME]: Icon.Home,
  [AccountSubtype.TAX]: Icon.Receipt,
  [AccountSubtype.TRANSFER]: Icon.SwapHorizontal,
};

export function getCategoryKinds(copyTone?: CopyToneId): readonly AccountKind[] {
  const copy = getCopyCatalog(copyTone).accountForm;
  return [AccountType.EXPENSE, AccountType.INCOME].flatMap(type =>
    ACCOUNT_SUBTYPES_BY_TYPE[type].map(subtype => ({
      key: `${type.toLowerCase()}_${subtype.toLowerCase()}`,
      type,
      subtype,
      label: formatAccountSubtypeLabel(subtype, copyTone),
      icon: CATEGORY_ICONS[subtype] ?? (type === AccountType.INCOME ? Icon.TrendingUp : Icon.Tag),
      caption: type === AccountType.INCOME ? copy.incomeCategory : copy.expenseCategory,
      tone: type === AccountType.INCOME ? ('income' as const) : ('expense' as const),
    })),
  );
}

export function isCarouselAccountType(type: AccountType): boolean {
  return (
    type === AccountType.ASSET ||
    type === AccountType.LIABILITY ||
    type === AccountType.EQUITY ||
    type === AccountType.INCOME ||
    type === AccountType.EXPENSE
  );
}

export function getAccountTypeIcon(type: AccountType): IconName {
  switch (type) {
    case AccountType.ASSET:
      return Icon.Wallet;
    case AccountType.LIABILITY:
      return Icon.CreditCard;
    case AccountType.EQUITY:
      return Icon.Scale;
    case AccountType.INCOME:
      return Icon.TrendingUp;
    case AccountType.EXPENSE:
      return Icon.Tag;
  }
}

export function getAccountTypeDescription(type: AccountType, copyTone?: CopyToneId): string {
  const copy = getCopyCatalog(copyTone).accountForm;
  switch (type) {
    case AccountType.ASSET:
      return copy.assetCaption;
    case AccountType.LIABILITY:
      return copy.liabilityCaption;
    case AccountType.EQUITY:
      return copy.equityCaption;
    case AccountType.INCOME:
      return copy.incomeTypeDescription;
    case AccountType.EXPENSE:
      return copy.expenseTypeDescription;
  }
}

export function resolveAccountSubtypeParam(
  type: AccountType,
  param?: string,
): AccountSubtype | null {
  const subtype = param?.toUpperCase();
  return subtype && isAccountSubtype(subtype) && isSubtypeAllowedForType(type, subtype)
    ? subtype
    : null;
}

export function getAccountKind(
  type: AccountType,
  subtype: AccountSubtype,
  copyTone?: CopyToneId,
): AccountKind | null {
  if (!isCarouselAccountType(type) || !isSubtypeAllowedForType(type, subtype)) return null;
  if (type === AccountType.INCOME || type === AccountType.EXPENSE) {
    return (
      getCategoryKinds(copyTone).find(kind => kind.type === type && kind.subtype === subtype) ??
      null
    );
  }
  const standard = getAccountKinds(copyTone).find(
    kind => kind.type === type && kind.subtype === subtype,
  );
  if (standard) return standard;
  const copy = getCopyCatalog(copyTone).accountForm;
  const isAsset = type === AccountType.ASSET;
  const isEquity = type === AccountType.EQUITY;
  return {
    key: `${type.toLowerCase()}_${subtype.toLowerCase()}`,
    type,
    subtype,
    label: formatAccountSubtypeLabel(subtype, copyTone),
    icon: isEquity
      ? Icon.Scale
      : isAsset
        ? Icon.Bank
        : isLoanSubtype(subtype)
          ? Icon.Bank
          : Icon.CreditCard,
    caption: isEquity ? copy.equityCaption : isAsset ? copy.assetCaption : copy.liabilityCaption,
    tone: isEquity ? 'neutral' : isAsset ? 'asset' : 'liability',
  };
}

/** Assign each account type/subtype pair a distinct color from the appearance palette. */
export function getAccountSubtypeColor(type: AccountType, subtype: AccountSubtype): string {
  const index = ACCOUNT_SUBTYPE_PAIRS.indexOf(`${type}:${subtype}`);
  const paletteIndex = Math.round(
    (Math.max(0, index) * (ACCOUNT_COLOR_PALETTE.length - 1)) / (ACCOUNT_SUBTYPE_PAIRS.length - 1),
  );
  return ACCOUNT_COLOR_PALETTE[paletteIndex] ?? ACCOUNT_COLOR_PALETTE[0]!;
}

/** Keep a selected nonstandard kind immediately after the last item of its type. */
export function getAccountCarouselKinds(
  type: AccountType,
  subtype: AccountSubtype,
  copyTone?: CopyToneId,
): readonly AccountKind[] {
  const selected = getAccountKind(type, subtype, copyTone);
  if (!selected) return [];
  if (type === AccountType.INCOME || type === AccountType.EXPENSE)
    return getCategoryKinds(copyTone);
  const accountKinds = getAccountKinds(copyTone);
  if (accountKinds.some(kind => kind.key === selected.key)) return accountKinds;
  const items = [...accountKinds];
  const groupEnd = items.reduce((last, kind, index) => (kind.type === type ? index : last), -1);
  items.splice(groupEnd + 1, 0, selected);
  return items;
}

export function resolveAccountKindPresentation(
  type: AccountType,
  subtype: AccountSubtype,
  isEditMode: boolean,
  copyTone?: CopyToneId,
) {
  const copy = getCopyCatalog(copyTone).accountForm;
  const kind = getAccountKind(type, subtype, copyTone);
  return {
    balanceLabel: isEditMode
      ? copy.currentBalance
      : type === AccountType.LIABILITY
        ? copy.owedToday
        : copy.balanceNow,
    submitLabel: isEditMode
      ? copy.saveChanges
      : copy.addKind((kind?.label ?? formatAccountSubtypeLabel(subtype, copyTone)).toLowerCase()),
  } as const;
}

const KIND_WORDS: readonly {
  words: readonly string[];
  type: AccountType;
  subtype: AccountSubtype;
}[] = [
  { words: ['card', 'credit'], type: AccountType.LIABILITY, subtype: AccountSubtype.CREDIT_CARD },
  { words: ['loan', 'emi'], type: AccountType.LIABILITY, subtype: AccountSubtype.LOAN },
  { words: ['mortgage'], type: AccountType.LIABILITY, subtype: AccountSubtype.MORTGAGE },
  { words: ['savings'], type: AccountType.ASSET, subtype: AccountSubtype.BANK_SAVINGS },
  { words: ['fd', 'deposit'], type: AccountType.ASSET, subtype: AccountSubtype.FIXED_DEPOSIT },
  { words: ['cash'], type: AccountType.ASSET, subtype: AccountSubtype.CASH },
  {
    words: ['wallet', 'paytm', 'upi', 'phonepe', 'gpay'],
    type: AccountType.ASSET,
    subtype: AccountSubtype.WALLET,
  },
];

/** First matching rule in the plan's order wins when names contain several kinds. */
export function suggestAccountKind(
  name: string,
  currentKind?: SuggestedAccountKind,
): SuggestedAccountKind | null {
  const words = new Set(name.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []);
  const suggestion = KIND_WORDS.find(rule => rule.words.some(word => words.has(word)));
  if (!suggestion) return null;
  if (currentKind?.type === suggestion.type && currentKind.subtype === suggestion.subtype)
    return null;
  return { type: suggestion.type, subtype: suggestion.subtype };
}
