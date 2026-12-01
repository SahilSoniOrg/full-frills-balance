import { AppConfig } from '@/src/constants';
import { AccountRole, JournalEntryLine, TabType } from '@/src/types/domainJournal';
import { AccountType, TransactionType } from '@/src/types/enums';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';

import { filterGuidedLegAccounts } from '@/src/services/journal/guidedJournalAccountEligibility';
import { formatManualBaseRate } from '@/src/domain/accounting/manualBaseRate';
import { parsePositiveRate } from '@/src/domain/accounting/parsePositiveRate';
import { hasNegativeAmountSign } from '@/src/domain/money/amountInput';
import { formatRoundedAmount } from '@/src/domain/money/money';

export function parseSimpleAmountInput(amount: string): number {
  if (hasNegativeAmountSign(amount)) return 0;
  return parseFloat(amount.replace(/[^0-9.]/g, '')) || 0;
}

/** Source amount wins even when it is an empty string; dest is only a missing-line fallback. */
export function resolveSimpleHeroAmount(
  sourceAmount: string | undefined,
  destinationAmount: string | undefined,
): string {
  return sourceAmount ?? destinationAmount ?? '';
}

export interface SimpleCrossCurrencySyncInput {
  isCrossCurrency: boolean;
  exchangeRate: number | null;
  sourceBaseRate: number | null;
  destBaseRate: number | null;
  sourceCurrency?: string;
  destCurrency?: string;
  destPrecision: number;
  baseCurrency: string;
  amount: string;
  convertedAmount: number;
  sourceLine: Pick<JournalEntryLine, 'id' | 'exchangeRate' | 'amount'>;
  destinationLine: Pick<JournalEntryLine, 'id' | 'exchangeRate' | 'amount'>;
}

/** Builds line patch map for simple-mode cross-currency amount/rate sync. */
export function buildSimpleCrossCurrencyLineUpdates(
  input: SimpleCrossCurrencySyncInput,
): Record<string, Partial<JournalEntryLine>> {
  const {
    isCrossCurrency,
    exchangeRate,
    sourceBaseRate,
    destBaseRate,
    sourceCurrency,
    destCurrency,
    destPrecision,
    baseCurrency,
    amount,
    convertedAmount,
    sourceLine,
    destinationLine,
  } = input;

  const updates: Record<string, Partial<JournalEntryLine>> = {};
  const needsBaseCurrencyRates = Boolean(
    sourceCurrency &&
    destCurrency &&
    (sourceCurrency !== baseCurrency || destCurrency !== baseCurrency),
  );
  const hasResolvedBaseRates =
    parsePositiveRate(sourceBaseRate) !== null && parsePositiveRate(destBaseRate) !== null;

  if ((isCrossCurrency && exchangeRate) || (needsBaseCurrencyRates && hasResolvedBaseRates)) {
    const formattedConverted = formatRoundedAmount(convertedAmount, destPrecision);

    if (sourceCurrency !== baseCurrency && sourceBaseRate) {
      const srcRateStr = formatManualBaseRate(sourceBaseRate);
      if (sourceLine.exchangeRate !== srcRateStr) {
        updates[sourceLine.id] = { exchangeRate: srcRateStr };
      }
    } else if (sourceLine.exchangeRate) {
      updates[sourceLine.id] = { exchangeRate: '' };
    }

    if (destCurrency !== baseCurrency && destBaseRate) {
      const dstRateStr = formatManualBaseRate(destBaseRate);
      if (destinationLine.exchangeRate !== dstRateStr) {
        updates[destinationLine.id] = { exchangeRate: dstRateStr };
      }
    } else if (destinationLine.exchangeRate) {
      updates[destinationLine.id] = { exchangeRate: '' };
    }

    const destinationAmount = isCrossCurrency ? formattedConverted : amount;
    if (destinationLine.amount !== destinationAmount) {
      updates[destinationLine.id] = {
        ...updates[destinationLine.id],
        amount: destinationAmount,
      };
    }
  } else if (!isCrossCurrency && sourceCurrency && destCurrency) {
    if (destinationLine.amount !== amount) {
      updates[destinationLine.id] = { amount };
    }
  } else if (!isCrossCurrency && !needsBaseCurrencyRates) {
    if (sourceLine.exchangeRate) updates[sourceLine.id] = { exchangeRate: '' };
    if (destinationLine.exchangeRate) updates[destinationLine.id] = { exchangeRate: '' };
    if (destinationLine.amount !== amount) {
      updates[destinationLine.id] = {
        ...updates[destinationLine.id],
        amount,
      };
    }
  }

  return updates;
}

export interface SimpleFormSectionConfig {
  title: string;
  accounts: AccountFields[];
  selectedId: AccountId;
  role: AccountRole;
}

/** Keep the active picker choice visible even when archive filtering hides it from the default set. */
export function ensureSelectedAccountVisible(
  sectionAccounts: AccountFields[],
  selectedId: AccountId,
  accountPool: AccountFields[],
): AccountFields[] {
  if (!selectedId || selectedId === EMPTY_ACCOUNT_ID) return sectionAccounts;
  if (sectionAccounts.some(account => account.id === selectedId)) return sectionAccounts;

  const selected = accountPool.find(account => account.id === selectedId);
  return selected ? [selected, ...sectionAccounts] : sectionAccounts;
}

export function resolveAccountLeg(
  sections: Pick<SimpleFormSectionConfig, 'title' | 'accounts' | 'role'>[],
  role: AccountRole,
  selectedId: AccountId | undefined,
  accounts: AccountFields[],
  fallbackTitle: string,
) {
  const section = sections.find(candidate => candidate.role === role);
  return {
    section,
    label: section?.title ?? fallbackTitle,
    account: selectedId ? accounts.find(account => account.id === selectedId) : undefined,
    accounts: section?.accounts ?? [],
  };
}

export function buildSimpleFormAccountSections(
  type: TabType,
  options: {
    leafAccounts: AccountFields[];
    accountPool: AccountFields[];
    sourceId: AccountId;
    destinationId: AccountId;
    personAccountIds?: ReadonlySet<AccountId>;
  },
): SimpleFormSectionConfig[] {
  const { leafAccounts, accountPool, sourceId, destinationId, personAccountIds } = options;

  const getLegAccounts = (side: TransactionType) => {
    const guidedAccounts = filterGuidedLegAccounts(leafAccounts, type, side);
    const personAccountType =
      type === 'expense' && side === TransactionType.DEBIT
        ? AccountType.ASSET
        : type === 'income' && side === TransactionType.CREDIT
          ? AccountType.LIABILITY
          : undefined;
    if (!personAccountType || !personAccountIds) return guidedAccounts;
    return [
      ...guidedAccounts,
      ...leafAccounts.filter(
        account => personAccountIds.has(account.id) && account.accountType === personAccountType,
      ),
    ];
  };

  const transferAccounts =
    type === 'transfer'
      ? ensureSelectedAccountVisible(
          ensureSelectedAccountVisible(
            getLegAccounts(TransactionType.CREDIT),
            sourceId,
            accountPool,
          ),
          destinationId,
          accountPool,
        )
      : null;
  const sourceAccounts =
    transferAccounts ??
    ensureSelectedAccountVisible(getLegAccounts(TransactionType.CREDIT), sourceId, accountPool);
  const destinationAccounts =
    transferAccounts ??
    ensureSelectedAccountVisible(getLegAccounts(TransactionType.DEBIT), destinationId, accountPool);

  if (type === 'expense') {
    return [
      {
        title: AppConfig.strings.transactionFlow.simpleEntry.toCategory,
        accounts: destinationAccounts,
        selectedId: destinationId,
        role: 'destination',
      },
      {
        title: AppConfig.strings.transactionFlow.simpleEntry.fromAccount,
        accounts: sourceAccounts,
        selectedId: sourceId,
        role: 'source',
      },
    ];
  }

  if (type === 'income') {
    return [
      {
        title: AppConfig.strings.transactionFlow.simpleEntry.fromSource,
        accounts: sourceAccounts,
        selectedId: sourceId,
        role: 'source',
      },
      {
        title: AppConfig.strings.transactionFlow.simpleEntry.toAccount,
        accounts: destinationAccounts,
        selectedId: destinationId,
        role: 'destination',
      },
    ];
  }

  return [
    {
      title: AppConfig.strings.transactionFlow.simpleEntry.sourceAccount,
      accounts: sourceAccounts,
      selectedId: sourceId,
      role: 'source',
    },
    {
      title: AppConfig.strings.transactionFlow.simpleEntry.destinationAccount,
      accounts: destinationAccounts,
      selectedId: destinationId,
      role: 'destination',
    },
  ];
}

export function buildSimpleDefaultDescription(
  type: TabType,
  sourceAccount: AccountFields | undefined,
  destAccount: AccountFields | undefined,
): string {
  if (type === 'expense' && destAccount) {
    return AppConfig.strings.transactionFlow.simpleEntry.defaultDescriptions.expense(
      destAccount.name,
    );
  }
  if (type === 'income' && sourceAccount) {
    return AppConfig.strings.transactionFlow.simpleEntry.defaultDescriptions.income(
      sourceAccount.name,
    );
  }
  return AppConfig.strings.transactionFlow.simpleEntry.defaultDescriptions.transfer;
}

/** Whether a remembered account id applies as default for the given simple tab and leg. */
export function shouldApplyLastUsedAccountDefault(
  type: TabType,
  role: 'source' | 'destination',
  currentId: AccountId,
): boolean {
  if (currentId && currentId !== EMPTY_ACCOUNT_ID) return false;
  if (role === 'source') {
    return type === 'transfer' || type === 'expense';
  }
  return type === 'transfer' || type === 'income';
}
