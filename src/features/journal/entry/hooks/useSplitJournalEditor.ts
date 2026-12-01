import type { AccountFields } from '@/src/types/plainDtos';
import { useAccountSelection } from '@/src/features/journal/hooks/useAccountSelection';
import {
  buildWorkplaceRowFx,
  getLineRateFetchState,
  useWorkplaceLineEdits,
  type RowFx,
} from '@/src/features/journal/entry/hooks/workplaceRowFx';
import { SplitJournalController } from '@/src/features/journal/entry/modes/split/splitJournalState';
import type { SplitRowState } from '@/src/services/journal/splitJournalHelpers';
import {
  selectSplitDraftLines,
  useSplitDraftProjection,
} from '@/src/features/journal/entry/modes/split/splitDraftProjection';
import { parsePositiveRate } from '@/src/domain/accounting/parsePositiveRate';
import {
  buildMissingLineAccountMetadataUpdates,
  isAccountAllowedOnSplitCreditRow,
  isAccountAllowedOnSplitDebitRow,
  lineAccountPatch,
} from '@/src/services/journal/journalEditorHelpers';
import { parseSimpleAmountInput } from '@/src/services/journal/simpleJournalHelpers';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { TabType } from '@/src/types/domainJournal';
import type { JournalEntryLine } from '@/src/types/domainJournal';
import { TransactionType } from '@/src/types/enums';
import { pinnedArchivedAccountIds } from '@/src/domain/accounts/accountArchive';
import {
  filterGuidedLegAccounts,
  filterGuidedLegAccountsWithPeople,
} from '@/src/services/journal/guidedJournalAccountEligibility';
import { getInferredAccountType } from '@/src/domain/journal/journalAccountTypes';
import { preferences } from '@/src/services/preferences';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useJournalEditor } from './useJournalEditor';

export interface UseSplitJournalEditorProps {
  accounts: AccountFields[];
  workplaceCurrency: string;
  personAccountIds?: ReadonlySet<AccountId>;
  editor: Pick<
    ReturnType<typeof useJournalEditor>,
    | 'setIsGuidedMode'
    | 'isEdit'
    | 'isSubmitting'
    | 'lines'
    | 'updateLine'
    | 'updateLines'
    | 'fetchRatesForLines'
    | 'setLines'
    | 'addLine'
    | 'transactionType'
    | 'setTransactionType'
    | 'journalDate'
  > &
    Partial<Pick<ReturnType<typeof useJournalEditor>, 'rateFetchStates' | 'valuationCurrency'>>;
}

function normalizeCurrency(currency: string | undefined): string | undefined {
  return currency?.trim().toUpperCase() || undefined;
}

/** Existing same-currency allocations that never stored their own workplace rate. */
function sameCurrencyRateSeeds(
  sourceCurrency: string,
  sourceRate: string | number,
  lines: { id: string; currency: string | undefined; exchangeRate?: string | number }[],
): Record<string, { exchangeRate: string }> {
  const rate = String(sourceRate);
  const updates: Record<string, { exchangeRate: string }> = {};
  lines.forEach(line => {
    if (line.currency !== sourceCurrency || parsePositiveRate(line.exchangeRate) != null) return;
    updates[line.id] = { exchangeRate: rate };
  });
  return updates;
}

export function useSplitJournalEditor({
  accounts,
  workplaceCurrency,
  personAccountIds,
  editor,
}: UseSplitJournalEditorProps): SplitJournalController {
  const initializedRef = useRef(false);
  const seededRef = useRef(false);

  const {
    addLine,
    setLines,
    setIsGuidedMode,
    isEdit,
    isSubmitting,
    updateLine,
    updateLines,
    fetchRatesForLines,
  } = editor;

  const { sourceLine, destinationLines } = useMemo(
    () => selectSplitDraftLines(editor.lines),
    [editor.lines],
  );
  const lineSourceAccountId = sourceLine?.accountId ?? EMPTY_ACCOUNT_ID;
  const transactionType = editor.transactionType;

  const resolvePatchWithFallback = useCallback(
    (
      accountId: AccountId,
      side: TransactionType,
      fallback?: Partial<Pick<AccountFields, 'name' | 'accountType' | 'currencyCode'>>,
    ) => {
      const account = accounts.find(candidate => candidate.id === accountId);
      const patch = lineAccountPatch(
        accountId,
        account,
        fallback?.accountType ?? getInferredAccountType(transactionType, side),
      );
      if (!account && fallback) {
        patch.accountName = fallback.name ?? '';
        patch.accountType = fallback.accountType ?? patch.accountType;
        patch.accountCurrency = fallback.currencyCode;
      }
      return patch;
    },
    [accounts, transactionType],
  );

  const setSourceAccountId = useCallback(
    (
      accountId: AccountId,
      fallback?: Partial<Pick<AccountFields, 'name' | 'accountType' | 'currencyCode'>>,
    ) => {
      if (!sourceLine) return;
      updateLine(
        sourceLine.id,
        resolvePatchWithFallback(accountId, TransactionType.CREDIT, fallback),
      );
    },
    [resolvePatchWithFallback, sourceLine, updateLine],
  );

  const setTotalAmount = useCallback(
    (amount: string) => {
      if (sourceLine) updateLine(sourceLine.id, { amount });
    },
    [sourceLine, updateLine],
  );

  const addSplitRow = useCallback(() => {
    addLine();
  }, [addLine]);
  const addSplitRowWithAccount = useCallback(
    (
      accountId: AccountId,
      fallback?: Partial<Pick<AccountFields, 'name' | 'accountType' | 'currencyCode'>>,
    ) => {
      const patch = resolvePatchWithFallback(accountId, TransactionType.DEBIT, fallback);

      if (
        destinationLines.length === 1 &&
        (!destinationLines[0].accountId || destinationLines[0].accountId === EMPTY_ACCOUNT_ID) &&
        destinationLines[0].amount === ''
      ) {
        updateLine(destinationLines[0].id, { ...patch, exchangeRate: '' });
        return;
      }

      addLine(TransactionType.DEBIT, {
        ...patch,
        amount: '',
        notes: '',
        exchangeRate: '',
      });
    },
    [addLine, destinationLines, resolvePatchWithFallback, updateLine],
  );
  const removeSplitRow = useCallback(
    (id: string) => {
      setLines(previous => {
        const splitRows = previous.filter(line => line.transactionType === TransactionType.DEBIT);
        const targetIsSplitRow = splitRows.some(line => line.id === id);

        // A split entry must retain at least one allocation row. Keeping the
        // invariant here protects callers beyond the current swipe UI.
        if (!targetIsSplitRow || splitRows.length <= 1) return previous;

        return previous.filter(line => line.id !== id);
      });
    },
    [setLines],
  );
  const removeSplitRowsForAccounts = useCallback(
    (accountIds: readonly AccountId[]) => {
      const ids = new Set(accountIds);
      if (ids.size === 0) return;
      setLines(previous => {
        const splitRows = previous.filter(line => line.transactionType === TransactionType.DEBIT);
        const remaining = splitRows.filter(line => !ids.has(line.accountId));
        const isSelectedSplitRow = (line: JournalEntryLine) =>
          line.transactionType === TransactionType.DEBIT && ids.has(line.accountId);
        if (remaining.length > 0) return previous.filter(line => !isSelectedSplitRow(line));
        const blank = splitRows.find(line => ids.has(line.accountId)) ?? splitRows[0];
        if (!blank) return previous;
        return previous.flatMap(line => {
          if (line.id !== blank.id) return isSelectedSplitRow(line) ? [] : [line];
          return [
            {
              ...blank,
              ...lineAccountPatch(
                EMPTY_ACCOUNT_ID,
                undefined,
                getInferredAccountType(transactionType, TransactionType.DEBIT),
              ),
              amount: '',
              notes: '',
              exchangeRate: '',
            },
          ];
        });
      });
    },
    [setLines, transactionType],
  );
  const updateSplitAmounts = useCallback(
    (updates: Record<string, string>) => {
      const lineUpdates = Object.entries(updates).reduce<Record<string, { amount: string }>>(
        (batch, [id, amount]) => {
          batch[id] = { amount };
          return batch;
        },
        {},
      );
      updateLines(lineUpdates);
    },
    [updateLines],
  );

  const pinnedAccountIds = useMemo(() => {
    const selectedIds = [
      lineSourceAccountId !== EMPTY_ACCOUNT_ID ? lineSourceAccountId : undefined,
      ...destinationLines.map(line => line.accountId),
    ].filter((id): id is AccountId => !!id && id !== EMPTY_ACCOUNT_ID);
    return pinnedArchivedAccountIds(selectedIds, accounts);
  }, [accounts, destinationLines, lineSourceAccountId]);

  const { leafAccounts } = useAccountSelection({
    accounts,
    pinnedAccountIds,
  });

  const sourceAccounts = useMemo(
    () =>
      filterGuidedLegAccountsWithPeople(
        leafAccounts,
        transactionType,
        TransactionType.CREDIT,
        personAccountIds,
      ),
    [leafAccounts, personAccountIds, transactionType],
  );
  const allocationAccounts = useMemo(
    () => filterGuidedLegAccounts(leafAccounts, transactionType, TransactionType.DEBIT),
    [leafAccounts, transactionType],
  );

  const setTransactionType = useCallback(
    (nextType: TabType) => {
      if (nextType === editor.transactionType) return;

      editor.setTransactionType(nextType);
      const accountsById = new Map(accounts.map(account => [account.id, account]));
      const clearInvalidSelection = (
        line: (typeof editor.lines)[number],
        side: TransactionType,
      ) => {
        if (!line.accountId || line.accountId === EMPTY_ACCOUNT_ID) return;
        const account = accountsById.get(line.accountId);
        const isAllowed =
          account &&
          (side === TransactionType.DEBIT
            ? isAccountAllowedOnSplitDebitRow(account, nextType, personAccountIds)
            : isAccountAllowedOnSplitCreditRow(account, nextType, personAccountIds));
        if (isAllowed) return;

        updateLine(
          line.id,
          lineAccountPatch(EMPTY_ACCOUNT_ID, undefined, getInferredAccountType(nextType, side)),
        );
      };

      if (sourceLine) clearInvalidSelection(sourceLine, TransactionType.CREDIT);
      destinationLines.forEach(line => clearInvalidSelection(line, TransactionType.DEBIT));
    },
    [accounts, destinationLines, editor, personAccountIds, sourceLine, updateLine],
  );

  const resolvedSourceAccountId = useMemo(() => {
    if (lineSourceAccountId !== EMPTY_ACCOUNT_ID) return lineSourceAccountId;
    if (isEdit) return EMPTY_ACCOUNT_ID;
    const lastSourceId = preferences.journalNav.lastUsedSourceAccountId;
    if (lastSourceId && sourceAccounts.some(a => a.id === lastSourceId)) {
      return lastSourceId;
    }
    return EMPTY_ACCOUNT_ID;
  }, [isEdit, lineSourceAccountId, sourceAccounts]);

  useEffect(() => {
    if (lineSourceAccountId !== EMPTY_ACCOUNT_ID) return;
    if (resolvedSourceAccountId !== EMPTY_ACCOUNT_ID) {
      setSourceAccountId(resolvedSourceAccountId);
    }
  }, [lineSourceAccountId, resolvedSourceAccountId, setSourceAccountId]);

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    setIsGuidedMode(false);
  }, [setIsGuidedMode]);

  useEffect(() => {
    const updates = buildMissingLineAccountMetadataUpdates(editor.lines, accounts);
    if (Object.keys(updates).length > 0) updateLines(updates);
  }, [accounts, editor.lines, updateLines]);

  const sourceAccount = useMemo(
    () =>
      accounts.find(account => account.id === resolvedSourceAccountId) ??
      (resolvedSourceAccountId &&
      resolvedSourceAccountId !== EMPTY_ACCOUNT_ID &&
      sourceLine?.accountId === resolvedSourceAccountId &&
      sourceLine.accountName
        ? ({
            id: sourceLine.accountId,
            name: sourceLine.accountName,
            accountType: sourceLine.accountType,
            currencyCode: sourceLine.accountCurrency ?? workplaceCurrency,
          } as AccountFields)
        : undefined),
    [accounts, resolvedSourceAccountId, sourceLine, workplaceCurrency],
  );
  const displayCurrency = sourceAccount?.currencyCode || workplaceCurrency;
  const splitDraft = useSplitDraftProjection({
    lines: editor.lines,
    accounts,
    workplaceCurrency,
    sourceAccountId: resolvedSourceAccountId,
    precisionCurrency: displayCurrency,
  });
  const { precision, currencyContext, totals, totalAmount, splits } = splitDraft;
  const isValid = splitDraft.validation.valid;

  const sourceCurrency = normalizeCurrency(currencyContext.sourceCurrency);

  const splitFx = useMemo(() => {
    const byId: Record<string, RowFx> = {};
    splits.forEach(split => {
      byId[split.id] = buildWorkplaceRowFx(
        {
          amount: split.amount,
          accountCurrency: split.accountCurrency,
          exchangeRate: split.exchangeRate ?? '',
        },
        workplaceCurrency,
        getLineRateFetchState(
          editor.rateFetchStates ?? {},
          split.id,
          split.accountCurrency,
          editor.valuationCurrency ?? workplaceCurrency,
          editor.journalDate,
        ),
        editor.journalDate,
      );
    });
    return byId;
  }, [
    editor.journalDate,
    editor.rateFetchStates,
    editor.valuationCurrency,
    splits,
    workplaceCurrency,
  ]);

  const sourceFx = useMemo(
    () =>
      buildWorkplaceRowFx(
        {
          amount: totalAmount,
          accountCurrency: sourceCurrency ?? workplaceCurrency,
          exchangeRate: currencyContext.sourceExchangeRate ?? '',
        },
        workplaceCurrency,
        getLineRateFetchState(
          editor.rateFetchStates ?? {},
          sourceLine?.id ?? '',
          sourceCurrency,
          editor.valuationCurrency ?? workplaceCurrency,
          editor.journalDate,
        ),
        editor.journalDate,
      ),
    [
      currencyContext.sourceExchangeRate,
      editor.journalDate,
      editor.rateFetchStates,
      editor.valuationCurrency,
      sourceCurrency,
      sourceLine?.id,
      totalAmount,
      workplaceCurrency,
    ],
  );

  const rowFx = useMemo(() => {
    if (!sourceLine) return splitFx;
    return { ...splitFx, [sourceLine.id]: sourceFx };
  }, [sourceFx, sourceLine, splitFx]);

  const { updateAmount, updateConvertedAmount, resetRate } = useWorkplaceLineEdits(
    rowFx,
    updateLine,
    fetchRatesForLines,
  );

  useEffect(() => {
    if (!isEdit || seededRef.current) return;
    const sourceRate = sourceLine?.exchangeRate;
    if (!sourceCurrency || parsePositiveRate(sourceRate) == null || sourceRate == null) return;
    seededRef.current = true;
    const updates = sameCurrencyRateSeeds(
      sourceCurrency,
      sourceRate,
      destinationLines.map(line => ({
        id: line.id,
        currency: normalizeCurrency(
          accounts.find(candidate => candidate.id === line.accountId)?.currencyCode ||
            line.accountCurrency,
        ),
        exchangeRate: line.exchangeRate,
      })),
    );
    if (Object.keys(updates).length > 0) updateLines(updates);
  }, [accounts, destinationLines, isEdit, sourceCurrency, sourceLine, updateLines]);

  const hasResolvedRates = (fx: RowFx) => !fx.pair.needsBaseRate || fx.pair.status === 'resolved';
  const canEqualize =
    totals.total > 0 &&
    splits.length > 0 &&
    hasResolvedRates(sourceFx) &&
    splits.every(split => {
      const fx = splitFx[split.id];
      return Boolean(fx && hasResolvedRates(fx));
    });

  const updateSplitRow = useCallback(
    (id: string, patch: Partial<Pick<SplitRowState, 'accountId' | 'amount' | 'exchangeRate'>>) => {
      if (patch.accountId !== undefined) {
        const account = accounts.find(candidate => candidate.id === patch.accountId);
        updateLine(id, {
          exchangeRate: '',
          ...lineAccountPatch(
            patch.accountId,
            account,
            getInferredAccountType(transactionType, TransactionType.DEBIT),
          ),
        });
        return;
      }

      const { exchangeRate, ...linePatch } = patch;
      updateLine(id, {
        ...linePatch,
        ...(exchangeRate === undefined ? {} : { exchangeRate: String(exchangeRate) }),
      });
    },
    [accounts, transactionType, updateLine],
  );

  const updateSourceConvertedAmount = useCallback(
    (amount: string) => {
      if (!sourceLine) return;
      updateConvertedAmount(sourceLine.id, amount);
    },
    [sourceLine, updateConvertedAmount],
  );

  const resetSourceRate = useCallback(() => {
    if (!sourceLine) return;
    resetRate(sourceLine.id);
  }, [resetRate, sourceLine]);

  return useMemo(
    () => ({
      transactionType,
      setTransactionType,
      sourceAccountId: splitDraft.sourceAccountId,
      setSourceAccountId,
      totalAmount,
      setTotalAmount,
      splits,
      splitFx,
      sourceFx,
      canEqualize,
      addSplitRow,
      addSplitRowWithAccount,
      removeSplitRow,
      removeSplitRowsForAccounts,
      updateSplitRow,
      updateSplitAmounts,
      updateAmount,
      updateConvertedAmount,
      resetRate,
      updateSourceConvertedAmount,
      resetSourceRate,
      totals,
      isValid,
      validationError: splitDraft.validation.valid ? null : splitDraft.validation.error,
      allAccounts: accounts,
      sourceAccounts,
      allocationAccounts,
      sourceAccount,
      displayCurrency,
      precision,
      journalDate: editor.journalDate,
      currencyContext,
      isSubmitting,
      isValidTotal: parseSimpleAmountInput(totalAmount) > 0,
    }),
    [
      transactionType,
      setTransactionType,
      splitDraft,
      setSourceAccountId,
      totalAmount,
      splits,
      splitFx,
      sourceFx,
      canEqualize,
      addSplitRow,
      addSplitRowWithAccount,
      removeSplitRow,
      removeSplitRowsForAccounts,
      updateSplitRow,
      updateSplitAmounts,
      updateAmount,
      updateConvertedAmount,
      resetRate,
      updateSourceConvertedAmount,
      resetSourceRate,
      totals,
      isValid,
      accounts,
      sourceAccounts,
      allocationAccounts,
      sourceAccount,
      displayCurrency,
      precision,
      editor.journalDate,
      isSubmitting,
      setTotalAmount,
      currencyContext,
    ],
  );
}
