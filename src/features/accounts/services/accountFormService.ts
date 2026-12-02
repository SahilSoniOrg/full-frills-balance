import { IconName } from '@/src/components/core';
import type { AccountFields } from '@/src/types/plainDtos';
import { getDefaultSubtypeForType } from '@/src/types/accountSubtype';
import {
  getAccountTypeIcon,
  getDefaultAccountKind,
  resolveAccountSubtypeParam,
} from '@/src/features/accounts/helpers/accountKinds';
import { isValidIconName } from '@/src/types/domainIcons';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import { isDebitNormalAccountType } from '@/src/domain/accounts/accountClassification';
import { SerializedAccountMetadataPayload } from '@/src/types/plainDtos';
import {
  isCategoryAccountType,
  resolveInitialAccountType,
} from '@/src/features/accounts/helpers/accountFormHelpers';
import {
  AccountMetadataValues,
  resolveAccountIcon,
  serializeAccountMetadata,
  validateAccountMetadata,
} from '@/src/features/accounts/services/accountMetadataDomain';

export interface AccountFormRouteContext {
  pathname: string;
  typeParam?: string;
  subtypeParam?: string;
  previewName?: string;
  previewType?: string;
  previewCurrency?: string;
  previewIcon?: string;
}

export interface AccountFormDefaults {
  accountName: string;
  accountType: AccountType;
  accountSubtype: AccountSubtype;
  selectedCurrency: string;
  selectedIcon: IconName;
  /** Custom accent hex ('' = auto, derived from account type). */
  selectedColor: string;
  parentAccountId: AccountId;
  kindTouched?: boolean;
  hasCustomIcon?: boolean;
}

export function resolveAccountFormDefaults(
  route: AccountFormRouteContext,
  workplaceCurrency: string,
  existingAccount?: AccountFields | null,
): AccountFormDefaults {
  const initialType = resolveInitialAccountType({
    pathname: route.pathname,
    typeParam: route.typeParam,
    previewType: route.previewType,
  });

  if (existingAccount) {
    return {
      kindTouched: true,
      hasCustomIcon: isValidIconName(existingAccount.icon),
      accountName: existingAccount.name,
      accountType: existingAccount.accountType,
      accountSubtype:
        existingAccount.accountSubtype || getDefaultSubtypeForType(existingAccount.accountType),
      selectedCurrency: existingAccount.currencyCode,
      selectedIcon: resolveAccountIcon(existingAccount.accountType, existingAccount.icon),
      selectedColor: existingAccount.color || '',
      parentAccountId: existingAccount.parentAccountId || EMPTY_ACCOUNT_ID,
    };
  }

  const requestedSubtype = resolveAccountSubtypeParam(initialType, route.subtypeParam);
  const accountSubtype =
    requestedSubtype ??
    (initialType === AccountType.ASSET
      ? getDefaultAccountKind().subtype
      : getDefaultSubtypeForType(initialType));
  const defaultIcon = getAccountTypeIcon(initialType);

  return {
    kindTouched: requestedSubtype !== null,
    hasCustomIcon: isValidIconName(route.previewIcon),
    accountName: route.previewName || '',
    accountType: initialType,
    accountSubtype,
    selectedCurrency: route.previewCurrency || workplaceCurrency,
    selectedIcon: isValidIconName(route.previewIcon) ? route.previewIcon : defaultIcon,
    // Account appearance is independent of subtype swatches. Empty means use
    // the account type's semantic color until the user picks a custom color.
    selectedColor: '',
    parentAccountId: EMPTY_ACCOUNT_ID,
  };
}

export function resolveAccountInitialBalance(balanceData?: { balance: number } | null): string {
  if (!balanceData) return '';
  return balanceData.balance.toString();
}

export interface AccountSaveFormInput {
  accountName: string;
  accountType: AccountType;
  accountSubtype: AccountSubtype;
  selectedCurrency: string;
  selectedIcon: IconName;
  selectedColor: string;
  initialBalance: string;
  parentAccountId: AccountId;
  metadataValues: AccountMetadataValues;
  hasExistingMetadata: boolean;
  balanceData?: { balance: number; accountType?: AccountType } | null;
}

export interface AccountSavePayload {
  accountName: string;
  accountType: AccountType;
  accountSubtype: AccountSubtype;
  selectedCurrency: string;
  selectedIcon: IconName;
  selectedColor: string;
  initialBalance: string;
  balanceData?: { balance: number };
  parentAccountId?: AccountId;
  metadata?: SerializedAccountMetadataPayload;
}

export type BuildAccountSavePayloadResult =
  { ok: true; payload: AccountSavePayload } | { ok: false; error: string };

export function buildAccountSavePayload(
  input: AccountSaveFormInput,
): BuildAccountSavePayloadResult {
  const isCurrentCategory = isCategoryAccountType(input.accountType);

  if (!isCurrentCategory && input.initialBalance && isNaN(Number(input.initialBalance))) {
    return { ok: false, error: 'Initial balance must be a number' };
  }

  const metadataError = validateAccountMetadata(input.metadataValues, input.accountType);
  if (metadataError) {
    return { ok: false, error: metadataError };
  }

  const metadata = serializeAccountMetadata(
    input.metadataValues,
    input.accountType,
    input.hasExistingMetadata,
  );
  // The ledger's signed balance reverses when converting between debit-normal
  // and credit-normal types. Classify and persist against the converted balance.
  const balanceData = input.balanceData
    ? {
        ...input.balanceData,
        balance:
          input.balanceData.accountType !== undefined &&
          isDebitNormalAccountType(input.balanceData.accountType) !==
            isDebitNormalAccountType(input.accountType)
            ? -input.balanceData.balance
            : input.balanceData.balance,
      }
    : undefined;

  return {
    ok: true,
    payload: {
      accountName: input.accountName,
      accountType: input.accountType,
      accountSubtype: input.accountSubtype,
      selectedCurrency: input.selectedCurrency,
      selectedIcon: input.selectedIcon,
      selectedColor: input.selectedColor,
      initialBalance: isCurrentCategory ? '' : input.initialBalance,
      balanceData: isCurrentCategory ? undefined : balanceData,
      parentAccountId: input.parentAccountId || undefined,
      metadata,
    },
  };
}
