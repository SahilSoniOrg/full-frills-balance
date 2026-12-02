import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import type { CopyToneId } from '@/src/constants/copy/copyTone';
import { AccountSubtype, AccountType } from '@/src/types/enums';

export const ACCOUNT_SUBTYPES_BY_TYPE: Record<AccountType, readonly AccountSubtype[]> = {
  [AccountType.ASSET]: [
    AccountSubtype.CASH,
    AccountSubtype.WALLET,
    AccountSubtype.BANK_CHECKING,
    AccountSubtype.BANK_SAVINGS,
    AccountSubtype.FIXED_DEPOSIT,
    AccountSubtype.MONEY_MARKET,
    AccountSubtype.INVESTMENT,
    AccountSubtype.BROKERAGE,
    AccountSubtype.RETIREMENT,
    AccountSubtype.EMERGENCY_FUND,
    AccountSubtype.RECEIVABLE,
    AccountSubtype.TAX_RECEIVABLE,
    AccountSubtype.OTHER,
  ],
  [AccountType.LIABILITY]: [
    AccountSubtype.CREDIT_CARD,
    AccountSubtype.LINE_OF_CREDIT,
    AccountSubtype.OVERDRAFT,
    AccountSubtype.LOAN,
    AccountSubtype.MORTGAGE,
    AccountSubtype.STUDENT_LOAN,
    AccountSubtype.AUTO_LOAN,
    AccountSubtype.PERSONAL_LOAN,
    AccountSubtype.PAYABLE,
    AccountSubtype.TAX_PAYABLE,
    AccountSubtype.OTHER,
  ],
  [AccountType.EQUITY]: [
    AccountSubtype.OPENING_BALANCE,
    AccountSubtype.NET_WORTH_ADJUSTMENT,
    AccountSubtype.TRANSFER_CLEARING,
    AccountSubtype.OTHER,
  ],
  [AccountType.INCOME]: [
    AccountSubtype.SALARY,
    AccountSubtype.BUSINESS_INCOME,
    AccountSubtype.INTEREST_INCOME,
    AccountSubtype.DIVIDEND_INCOME,
    AccountSubtype.RENT_INCOME,
    AccountSubtype.TAX,
    AccountSubtype.OTHER,
  ],
  [AccountType.EXPENSE]: [
    AccountSubtype.FOOD,
    AccountSubtype.HOUSING,
    AccountSubtype.TRANSPORT,
    AccountSubtype.UTILITIES,
    AccountSubtype.HEALTHCARE,
    AccountSubtype.EDUCATION,
    AccountSubtype.ENTERTAINMENT,
    AccountSubtype.SHOPPING,
    AccountSubtype.TAX,
    AccountSubtype.TRANSFER,
    AccountSubtype.OTHER,
  ],
};

export const ACCOUNT_DEFAULT_SUBTYPE_BY_TYPE: Record<AccountType, AccountSubtype> = {
  [AccountType.ASSET]: AccountSubtype.CASH,
  [AccountType.LIABILITY]: AccountSubtype.CREDIT_CARD,
  [AccountType.EQUITY]: AccountSubtype.OPENING_BALANCE,
  [AccountType.INCOME]: AccountSubtype.SALARY,
  [AccountType.EXPENSE]: AccountSubtype.FOOD,
};

export function getDefaultSubtypeForType(accountType: AccountType): AccountSubtype {
  return ACCOUNT_DEFAULT_SUBTYPE_BY_TYPE[accountType] ?? AccountSubtype.OTHER;
}

export function isAccountType(value: string): value is AccountType {
  return Object.values(AccountType).includes(value as AccountType);
}

export function isAccountSubtype(value: string): value is AccountSubtype {
  return Object.values(AccountSubtype).includes(value as AccountSubtype);
}

export function getDefaultSubtypeForTypeLike(accountType: AccountType | string): AccountSubtype {
  if (isAccountType(accountType)) {
    return getDefaultSubtypeForType(accountType);
  }
  return AccountSubtype.OTHER;
}

export function formatAccountSubtypeLabel(subtype: AccountSubtype, copyTone?: CopyToneId): string {
  const mapped = getCopyCatalog(copyTone).ui.accounts.subtypes[subtype];
  if (mapped) return mapped;
  return subtype
    .toLowerCase()
    .split('_')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isSubtypeAllowedForType(
  accountType: AccountType,
  subtype?: AccountSubtype,
): boolean {
  if (!subtype) return true;
  return ACCOUNT_SUBTYPES_BY_TYPE[accountType].includes(subtype);
}
