import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import dayjs from 'dayjs';
import { generator as generateId } from '@/src/utils/idGenerator';
import { useExchangeRate } from '@/src/hooks/useExchangeRate';
import { AccountId, EMPTY_ACCOUNT_ID } from '@/src/types/ids';
import { TransactionType } from '@/src/types/enums';
import { MAX_BULK_JOURNAL_ROWS } from '@/src/constants/ledger-constants';
import { formatJournalLineRate } from '@/src/domain/accounting/manualBaseRate';
import {
  NO_FX_OVERRIDE,
  withConvertedAmount,
  withManualBaseRate,
  type FxFetchedRates,
  type FxPair,
} from '@/src/domain/accounting/fxPair';
import { buildFxPairDraft } from '@/src/hooks/useFxPairDraft';
import { fetchPairRates } from '@/src/hooks/useCrossCurrencyRates';
import {
  journalService,
  type PlannedJournalMode,
} from '@/src/services/journal/journalDomainService';

import { sanitizeAmount } from '@/src/domain/money/amountInput';
import { logger } from '@/src/services/observability/logger';
import { analytics } from '@/src/services/analytics';
import { triggerSaveOutcomeHaptic } from '@/src/design-system/haptics';
import type { AccountFields } from '@/src/types/plainDtos';
import type { JournalSuggestion } from '@/src/types/journalSuggestions';
import {
  isAccountAllowedOnGuidedLeg,
  resolveGuidedAccountsAfterTabChange,
} from '@/src/services/journal/guidedJournalAccountEligibility';
import {
  DUPLICATE_ACCOUNT_ERROR,
  buildBulkJournalEntries,
  getBulkJournalDuplicateAccountError,
  isBulkJournalRowEmpty,
  validateBulkJournalRow,
} from './bulkJournalHelpers';
import type {
  BulkJournalRow,
  BulkJournalDraft,
  BulkJournalRowActions,
  UseBulkJournalEditorProps,
} from '../types/bulkJournal';

const generateRowId = () => generateId();
const BULK_VALIDATION_DEBOUNCE_MS = 1000;
const LOADING_RATES: FxFetchedRates = {
  sourceBaseRate: null,
  destBaseRate: null,
  isLoading: true,
  error: null,
};
const IDLE_RATES: FxFetchedRates = {
  sourceBaseRate: null,
  destBaseRate: null,
  isLoading: false,
  error: null,
};

function reconcileVisibleValidation(
  previousRow: BulkJournalDraft,
  nextRow: BulkJournalDraft,
): BulkJournalDraft {
  const duplicateAccountError = getBulkJournalDuplicateAccountError(
    nextRow.sourceId,
    nextRow.destinationId,
  );
  if (duplicateAccountError) return { ...nextRow, validationError: duplicateAccountError };

  // Account distinctness is the only validation that should react immediately
  // to an account picker change. Full-row validation is debounced below.
  if (
    previousRow.validationError === DUPLICATE_ACCOUNT_ERROR &&
    previousRow.sourceId === nextRow.sourceId &&
    previousRow.destinationId === nextRow.destinationId
  ) {
    return { ...nextRow, validationError: DUPLICATE_ACCOUNT_ERROR };
  }

  return { ...nextRow, validationError: undefined };
}

function rowJournalDay(journalDate: number): string {
  return dayjs(journalDate).format('YYYY-MM-DD');
}

function resolveBulkRowFxPair(
  row: BulkJournalDraft,
  accounts: AccountFields[],
  workplaceCurrency: string,
): FxPair {
  const destCurrency = accounts.find(account => account.id === row.destinationId)?.currencyCode;
  return buildFxPairDraft({
    sourceCurrency: accounts.find(account => account.id === row.sourceId)?.currencyCode,
    destCurrency,
    baseCurrency: workplaceCurrency,
    fetchedRates: row.fxRates ?? IDLE_RATES,
    override: row.fxOverride,
    sourceAmount: sanitizeAmount(row.amount) || 0,
    destPrecision: getCurrencyPrecision(destCurrency),
  });
}

function projectRowFx(row: BulkJournalDraft, pair: FxPair): BulkJournalRow {
  if (!pair.needsBaseRate) {
    return {
      ...row,
      exchangeRate: '',
      sourceBaseRate: undefined,
      destBaseRate: undefined,
      isCrossCurrency: false,
      convertedAmount: 0,
      isLoadingRate: false,
      rateError: undefined,
      pair,
    };
  }
  return {
    ...row,
    exchangeRate: pair.isCrossCurrency && pair.pairRate ? formatJournalLineRate(pair.pairRate) : '',
    pair,
    sourceBaseRate: pair.sourceBaseRate ?? undefined,
    destBaseRate: pair.destBaseRate ?? undefined,
    isCrossCurrency: pair.isCrossCurrency,
    convertedAmount: pair.convertedAmount === null ? 0 : sanitizeAmount(pair.convertedAmount) || 0,
    isLoadingRate: pair.isLoading,
    rateError: pair.rateError ?? undefined,
  };
}

function projectRow(row: BulkJournalDraft, accounts: AccountFields[], workplaceCurrency: string) {
  return projectRowFx(row, resolveBulkRowFxPair(row, accounts, workplaceCurrency));
}

function createDraftProjector(accounts: AccountFields[], workplaceCurrency: string) {
  const cache = new WeakMap<BulkJournalDraft, BulkJournalRow>();
  return (draft: BulkJournalDraft) => {
    const cached = cache.get(draft);
    if (cached) return cached;
    const projected = projectRow(draft, accounts, workplaceCurrency);
    cache.set(draft, projected);
    return projected;
  };
}

function withValidationError(
  row: BulkJournalDraft,
  validationError: string | undefined,
): BulkJournalDraft {
  return row.validationError === validationError ? row : { ...row, validationError };
}

function validateDraftRow(
  row: BulkJournalDraft,
  accounts: AccountFields[],
  workplaceCurrency: string,
): string | undefined {
  const projected = projectRow(row, accounts, workplaceCurrency);
  return isBulkJournalRowEmpty(projected) ? undefined : validateBulkJournalRow(projected);
}

export function useBulkJournalEditor({
  workplaceId,
  workplaceCurrency,
  accounts,
  onSaveSuccess,
}: UseBulkJournalEditorProps) {
  const { fetchRequiredRate, fetchHistoricalRate } = useExchangeRate();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionInFlightRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Initialize with one empty row
  const createRow = useCallback((prevRow?: BulkJournalDraft): BulkJournalDraft => {
    if (prevRow) {
      return {
        id: generateRowId(),
        description: prevRow.description,
        notes: prevRow.notes,
        transactionType: prevRow.transactionType,
        amount: prevRow.amount,
        sourceId: prevRow.sourceId,
        destinationId: prevRow.destinationId,
        sourceAccountManuallySelected: false,
        destinationAccountManuallySelected: false,
        journalDate: prevRow.journalDate,
        validationError: undefined,
        fxRates: prevRow.fxRates,
        fxOverride: prevRow.fxOverride,
        plannedMode: prevRow.plannedMode,
      };
    }
    return {
      id: generateRowId(),
      description: '',
      notes: '',
      transactionType: 'transfer',
      amount: '',
      sourceId: EMPTY_ACCOUNT_ID,
      destinationId: EMPTY_ACCOUNT_ID,
      sourceAccountManuallySelected: false,
      destinationAccountManuallySelected: false,
      journalDate: Date.now(),
      validationError: undefined,
    };
  }, []);

  const [drafts, setDrafts] = useState<BulkJournalDraft[]>(() => [createRow()]);
  // A change in account metadata or currency invalidates every FX projection.
  // Otherwise memoized row cards can keep their props across sibling edits.
  const projectDraft = useMemo(
    () => createDraftProjector(accounts, workplaceCurrency),
    [accounts, workplaceCurrency],
  );
  const rows = useMemo(() => drafts.map(projectDraft), [drafts, projectDraft]);

  // Maintain a synchronous ref for immediate reads/writes inside callbacks to prevent race conditions during rapid updates
  const latestRowsRef = useRef(drafts);
  const validationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rateRequestSeqRef = useRef(new Map<string, number>());

  const clearValidationTimer = useCallback(() => {
    if (validationTimerRef.current) {
      clearTimeout(validationTimerRef.current);
      validationTimerRef.current = null;
    }
  }, []);

  const scheduleValidation = useCallback(() => {
    clearValidationTimer();
    validationTimerRef.current = setTimeout(() => {
      validationTimerRef.current = null;
      let changed = false;
      const validatedRows = latestRowsRef.current.map(row => {
        const nextRow = withValidationError(
          row,
          validateDraftRow(row, accounts, workplaceCurrency),
        );
        if (nextRow !== row) changed = true;
        return nextRow;
      });
      if (!changed) return;
      latestRowsRef.current = validatedRows;
      setDrafts(validatedRows);
    }, BULK_VALIDATION_DEBOUNCE_MS);
  }, [accounts, clearValidationTimer, workplaceCurrency]);

  useEffect(() => clearValidationTimer, [clearValidationTimer]);

  useEffect(() => {
    latestRowsRef.current = drafts;
  }, [drafts]);

  const commitRows = useCallback(
    (nextRows: BulkJournalDraft[], shouldScheduleValidation = true) => {
      latestRowsRef.current = nextRows;
      setDrafts(nextRows);
      if (shouldScheduleValidation) scheduleValidation();
    },
    [scheduleValidation],
  );

  const updateRow = useCallback(
    (rowId: string, update: (row: BulkJournalDraft) => BulkJournalDraft) => {
      const nextRows = latestRowsRef.current.map(row => (row.id === rowId ? update(row) : row));
      commitRows(nextRows);
      return nextRows.find(row => row.id === rowId);
    },
    [commitRows],
  );

  const refreshRates = useCallback(
    (rowId: string) => {
      const row = latestRowsRef.current.find(item => item.id === rowId);
      if (!row) return;
      const requestSeq = (rateRequestSeqRef.current.get(rowId) ?? 0) + 1;
      rateRequestSeqRef.current.set(rowId, requestSeq);

      const { sourceCurrency, destCurrency, needsBaseRate } = resolveBulkRowFxPair(
        row,
        accounts,
        workplaceCurrency,
      );
      updateRow(rowId, current =>
        reconcileVisibleValidation(current, {
          ...current,
          fxRates: needsBaseRate ? LOADING_RATES : null,
        }),
      );
      if (!needsBaseRate) return;

      void fetchPairRates(
        {
          sourceCurrency,
          destCurrency,
          baseCurrency: workplaceCurrency,
          journalDate: rowJournalDay(row.journalDate),
        },
        { fetchRequiredRate, fetchHistoricalRate },
      ).then(rates => {
        if (rateRequestSeqRef.current.get(rowId) !== requestSeq) return;
        updateRow(rowId, current =>
          reconcileVisibleValidation(current, { ...current, fxRates: rates }),
        );
      });
    },
    [accounts, fetchHistoricalRate, fetchRequiredRate, updateRow, workplaceCurrency],
  );

  const addRow = useCallback(() => {
    if (latestRowsRef.current.length >= MAX_BULK_JOURNAL_ROWS) return;
    const lastRow = latestRowsRef.current[latestRowsRef.current.length - 1];
    const nextRow = createRow(lastRow);
    commitRows([...latestRowsRef.current, nextRow]);
    if (nextRow.fxRates?.isLoading) refreshRates(nextRow.id);
  }, [commitRows, createRow, refreshRates]);

  const removeRow = useCallback(
    (id: string) => {
      const filtered = latestRowsRef.current.filter(r => r.id !== id);
      const nextRows = filtered.length > 0 ? filtered : [createRow()];
      commitRows(nextRows);
    },
    [commitRows, createRow],
  );

  const clearRows = useCallback(() => {
    clearValidationTimer();
    const nextRows = [createRow()];
    latestRowsRef.current = nextRows;
    setDrafts(nextRows);
    setSubmitError(null);
  }, [clearValidationTimer, createRow]);

  const setDescription = useCallback(
    (rowId: string, value: string) => {
      updateRow(rowId, row => reconcileVisibleValidation(row, { ...row, description: value }));
    },
    [updateRow],
  );

  const setNotes = useCallback(
    (rowId: string, value: string) => {
      updateRow(rowId, row => reconcileVisibleValidation(row, { ...row, notes: value }));
    },
    [updateRow],
  );

  const setPlannedMode = useCallback(
    (rowId: string, value: PlannedJournalMode) => {
      updateRow(rowId, row => ({ ...row, plannedMode: value }));
    },
    [updateRow],
  );

  const setAmount = useCallback(
    (rowId: string, value: string) => {
      updateRow(rowId, row => reconcileVisibleValidation(row, { ...row, amount: value }));
    },
    [updateRow],
  );

  const updateAndRefreshRates = useCallback(
    (rowId: string, update: (row: BulkJournalDraft) => BulkJournalDraft) => {
      updateRow(rowId, row =>
        reconcileVisibleValidation(row, { ...update(row), fxOverride: NO_FX_OVERRIDE }),
      );
      refreshRates(rowId);
    },
    [refreshRates, updateRow],
  );

  const setJournalDate = useCallback(
    (rowId: string, value: number) => {
      const row = latestRowsRef.current.find(item => item.id === rowId);
      if (row && rowJournalDay(row.journalDate) !== rowJournalDay(value)) {
        updateAndRefreshRates(rowId, current => ({ ...current, journalDate: value }));
        return;
      }
      updateRow(rowId, current =>
        reconcileVisibleValidation(current, { ...current, journalDate: value }),
      );
    },
    [updateAndRefreshRates, updateRow],
  );

  const setSourceAccount = useCallback(
    (rowId: string, value: AccountId) => {
      updateAndRefreshRates(rowId, row => ({
        ...row,
        sourceId: value,
        sourceAccountManuallySelected: Boolean(value && value !== EMPTY_ACCOUNT_ID),
        suggestionNotice: undefined,
      }));
    },
    [updateAndRefreshRates],
  );

  const setDestinationAccount = useCallback(
    (rowId: string, value: AccountId) => {
      updateAndRefreshRates(rowId, row => ({
        ...row,
        destinationId: value,
        destinationAccountManuallySelected: Boolean(value && value !== EMPTY_ACCOUNT_ID),
        suggestionNotice: undefined,
      }));
    },
    [updateAndRefreshRates],
  );

  const applySuggestion = useCallback(
    (rowId: string, suggestion: JournalSuggestion) => {
      analytics.trackFeatureUsage('journal', 'suggestion_accepted', {
        has_target_account:
          suggestion.route.sources.length + suggestion.route.destinations.length > 0,
        target_account_type: 'route',
        mode: 'batch',
      });
      setDescription(rowId, suggestion.description);
      updateRow(rowId, current => ({ ...current, suggestionNotice: undefined }));

      const row = latestRowsRef.current.find(item => item.id === rowId);
      if (!row) return;

      if (suggestion.route.sources.length > 1 || suggestion.route.destinations.length > 1) {
        updateRow(rowId, current => ({
          ...current,
          suggestionNotice:
            'This suggestion uses multiple accounts. Batch entries support one source and one destination, so only the description was applied.',
        }));
        return;
      }
      if (suggestion.route.sources.length !== 1 || suggestion.route.destinations.length !== 1)
        return;

      const sourceAccountId = suggestion.route.sources[0].id;
      const destinationAccountId = suggestion.route.destinations[0].id;
      const sourceAccount = sourceAccountId
        ? accounts.find(account => account.id === sourceAccountId)
        : undefined;
      const destinationAccount = destinationAccountId
        ? accounts.find(account => account.id === destinationAccountId)
        : undefined;

      const nextSourceId =
        !row.sourceAccountManuallySelected &&
        sourceAccount &&
        isAccountAllowedOnGuidedLeg(sourceAccount, row.transactionType, TransactionType.CREDIT)
          ? sourceAccount.id
          : row.sourceId;
      const nextDestinationId =
        !row.destinationAccountManuallySelected &&
        destinationAccount &&
        isAccountAllowedOnGuidedLeg(destinationAccount, row.transactionType, TransactionType.DEBIT)
          ? destinationAccount.id
          : row.destinationId;

      if (nextSourceId !== row.sourceId || nextDestinationId !== row.destinationId) {
        updateAndRefreshRates(rowId, current => ({
          ...current,
          sourceId: nextSourceId,
          destinationId: nextDestinationId,
          suggestionNotice: undefined,
        }));
      }
    },
    [accounts, setDescription, updateAndRefreshRates, updateRow],
  );

  const setTransactionType = useCallback(
    (rowId: string, value: BulkJournalRow['transactionType']) => {
      updateAndRefreshRates(rowId, row => {
        const nextAccounts = resolveGuidedAccountsAfterTabChange(
          value,
          new Map(accounts.map(account => [account.id, account])),
          row.sourceId,
          row.destinationId,
        );
        return {
          ...row,
          transactionType: value,
          sourceId: nextAccounts.sourceAccountId,
          destinationId: nextAccounts.destinationAccountId,
          sourceAccountManuallySelected:
            (nextAccounts.sourceAccountId === row.sourceId && row.sourceAccountManuallySelected) ||
            (nextAccounts.sourceAccountId === row.destinationId &&
              row.destinationAccountManuallySelected),
          destinationAccountManuallySelected:
            (nextAccounts.destinationAccountId === row.destinationId &&
              row.destinationAccountManuallySelected) ||
            (nextAccounts.destinationAccountId === row.sourceId &&
              row.sourceAccountManuallySelected),
          suggestionNotice: undefined,
        };
      });
    },
    [accounts, updateAndRefreshRates],
  );

  const setConvertedAmount = useCallback(
    (rowId: string, value: number) => {
      updateRow(rowId, row => {
        const override = withConvertedAmount(
          resolveBulkRowFxPair(row, accounts, workplaceCurrency),
          sanitizeAmount(String(value)) || 0,
        );
        return override
          ? reconcileVisibleValidation(row, { ...row, fxOverride: override })
          : reconcileVisibleValidation(row, row);
      });
    },
    [accounts, updateRow, workplaceCurrency],
  );

  const setManualBaseRate = useCallback(
    (rowId: string, role: 'source' | 'destination', value: string) => {
      updateRow(rowId, row => {
        const pair = resolveBulkRowFxPair(row, accounts, workplaceCurrency);
        if (!pair.needsBaseRate) return row;
        return reconcileVisibleValidation(row, {
          ...row,
          fxOverride: withManualBaseRate(pair, role, value),
        });
      });
    },
    [accounts, updateRow, workplaceCurrency],
  );

  const swapRowAccounts = useCallback(
    (rowId: string) => {
      updateAndRefreshRates(rowId, row => ({
        ...row,
        sourceId: row.destinationId,
        destinationId: row.sourceId,
        sourceAccountManuallySelected: row.destinationAccountManuallySelected,
        destinationAccountManuallySelected: row.sourceAccountManuallySelected,
        suggestionNotice: undefined,
      }));
    },
    [updateAndRefreshRates],
  );

  const refreshRowRate = useCallback(
    (rowId: string) => {
      updateRow(rowId, row => ({ ...row, fxOverride: NO_FX_OVERRIDE }));
      refreshRates(rowId);
    },
    [refreshRates, updateRow],
  );

  const isValid = useMemo(() => {
    if (rows.length === 0) return false;
    return rows.every(row => validateBulkJournalRow(row) === undefined);
  }, [rows]);

  const isAtMaxRows = rows.length >= MAX_BULK_JOURNAL_ROWS;

  const rowActions = useMemo<BulkJournalRowActions>(
    () => ({
      setDescription,
      setNotes,
      setPlannedMode,
      setAmount,
      setJournalDate,
      setTransactionType,
      setSourceAccount,
      setDestinationAccount,
      setConvertedAmount,
      setManualBaseRate,
      applySuggestion,
    }),
    [
      setAmount,
      applySuggestion,
      setConvertedAmount,
      setDescription,
      setDestinationAccount,
      setJournalDate,
      setManualBaseRate,
      setNotes,
      setPlannedMode,
      setSourceAccount,
      setTransactionType,
    ],
  );

  const saveAll = useCallback(async () => {
    if (submissionInFlightRef.current) return;

    clearValidationTimer();
    let hasErrors = false;
    const validatedRows = latestRowsRef.current.map(row => {
      const error = validateBulkJournalRow(projectRow(row, accounts, workplaceCurrency));
      if (error) hasErrors = true;
      return withValidationError(row, error);
    });

    if (hasErrors) {
      commitRows(validatedRows, false);
      setSubmitError('Please fix validation errors before saving.');
      return;
    }

    submissionInFlightRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const entries = buildBulkJournalEntries(
        latestRowsRef.current.map(row => projectRow(row, accounts, workplaceCurrency)),
        accounts,
        workplaceCurrency,
        workplaceId,
      );

      const result = await journalService.saveBulkJournalEntries(entries);

      if (!result.success) {
        triggerSaveOutcomeHaptic(false);
        setSubmitError(result.error || 'An error occurred while saving the journals.');
        return;
      }

      triggerSaveOutcomeHaptic(true);
      onSaveSuccess(latestRowsRef.current.length, result.summaries);
    } catch (err: unknown) {
      logger.error('Failed to save bulk journals', err);
      triggerSaveOutcomeHaptic(false);
      const message =
        err instanceof Error ? err.message : 'An error occurred while saving the journals.';
      setSubmitError(message);
    } finally {
      submissionInFlightRef.current = false;
      setIsSubmitting(false);
    }
  }, [accounts, clearValidationTimer, commitRows, workplaceId, workplaceCurrency, onSaveSuccess]);

  return {
    rows,
    isAtMaxRows,
    isValid,
    isSubmitting,
    submitError,
    addRow,
    removeRow,
    clearRows,
    rowActions,
    swapRowAccounts,
    refreshRowRate,
    saveAll,
  };
}
