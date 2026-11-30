import { useAccounts } from '@/src/components/account-selection';
import { AppConfig } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useJournalEntryAccountPicker } from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import { applyJournalLineAccountSelection } from '@/src/features/journal/entry/journalEntryAccountPickerPolicy';
import { resolveJournalEntryHeaderTitle } from '@/src/features/journal/entry/journalEntryPresentation';
import { useJournalEntryModeState } from '@/src/features/journal/entry/hooks/useJournalEntryModeState';
import { usePeopleTransferSeed } from '@/src/features/journal/entry/hooks/usePeopleTransferSeed';
import {
  createJournalDraftFingerprint,
  useJournalEntryLeaveGuard,
} from '@/src/features/journal/entry/hooks/useJournalEntryLeaveGuard';
import { useTransactionComposerSession } from '@/src/features/journal/entry/hooks/useTransactionComposerSession';
import { useBatchJournalSession } from '@/src/features/journal/entry/hooks/useBatchJournalSession';
import { applyJournalSuggestion } from '@/src/features/journal/entry/hooks/applyJournalSuggestion';
import {
  JournalSuggestionPage,
  useJournalSuggestions,
} from '@/src/features/journal/hooks/useJournalSuggestions';
import type { JournalSuggestion } from '@/src/types/journalSuggestions';
import type {
  ComposerAction,
  ComposerActionResult,
  ComposerDispatch,
  ComposerResult,
  ComposerState,
  ComposerDraft,
  ComposerPanels,
  TransferOpenItemPlan,
} from '@/src/features/journal/entry/composerState';
import { buildDraftAssessment } from '@/src/features/journal/entry/draftAssessment';
import {
  launchEditorOptions,
  launchPersonIntent,
  type JournalLaunch,
} from '@/src/features/journal/entry/journalLaunch';
import type { AccountId, OpenItemId, PersonId } from '@/src/types/ids';
import { AccountType, JournalStatus, TransactionType } from '@/src/types/enums';
import { SPLIT_SOURCE_LINE_ID } from '@/src/services/journal/splitJournalHelpers';
import { useBoundWorkplaceSaveGate } from '@/src/navigation/boundWorkplace';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { CURRENCY_SYMBOLS } from '@/src/constants/currency-definitions';
import { CurrencyFormatter } from '@/src/utils/currencyFormatter';
import { formatRoundedAmount } from '@/src/domain/money/money';
import { getJournalComposerTotals } from '@/src/services/accounting/JournalCalculator';
import { useInboxSourceRecords } from '@/src/features/journal/entry/hooks/useInboxSourceRecords';
import { createPersonWithReceivable, peopleReadService } from '@/src/services/people';
import { classifyPersonDebtPosting } from '@/src/domain/people';
import { useObservable } from '@/src/hooks/useObservable';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Composer seam. A tagged launch goes in; one view model and one mutator come
 * out. All existing editor/session hooks remain inside this implementation.
 */
export function useJournalComposer({ launch }: { launch: JournalLaunch }): ComposerResult {
  const seed = launch.seed;
  const { defaultCurrencyCode: workplaceCurrency } = useWorkplace();
  const { workplaceId, assertBound } = useBoundWorkplaceSaveGate();

  const { accounts } = useAccounts(workplaceId);
  const {
    data: peopleGroups,
    isLoading: peopleLoading,
    error: peopleError,
    retry: retryPeople,
  } = useObservable(
    () => peopleReadService.observePersonPickerGroups(workplaceId),
    [workplaceId],
    [],
    { resetKey: workplaceId },
  );
  const people = useMemo(
    () =>
      peopleGroups
        .filter(group => !group.archived)
        .map(group => ({
          id: group.personId,
          name: group.personName,
          icon: group.icon,
          color: group.color,
        })),
    [peopleGroups],
  );
  const transferOpenItemPlanRef = useRef<{
    personId: PersonId;
    targetAccountId: AccountId;
    allocationMode: 'fifo' | 'pick';
    allocations: readonly { openItemId: OpenItemId; amount: number }[];
  } | null>(null);
  const onTransferOpenItemPlanChange = useCallback(
    (plan: typeof transferOpenItemPlanRef.current) => {
      transferOpenItemPlanRef.current = plan;
    },
    [],
  );
  const onQuickAddPerson = useCallback(
    async (name: string, currencyCode?: string) => {
      const { account } = await createPersonWithReceivable(workplaceId, {
        name,
        currencyCode: currencyCode ?? workplaceCurrency,
      });
      return account.id;
    },
    [workplaceId, workplaceCurrency],
  );

  const leaveAfterSaveRef = useRef<() => void>(() => AppNavigation.back());
  const saveLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const getRepaymentAllocationRef = useRef<
    () => import('@/src/types/journalWrite').JournalRepaymentAllocation | undefined
  >(() => undefined);
  const reduceMotion = useReducedMotion();
  const [saveSuccessPulse, setSaveSuccessPulse] = useState(false);
  const onSuccess = useCallback(() => {
    if (saveLeaveTimerRef.current) clearTimeout(saveLeaveTimerRef.current);

    if (reduceMotion) {
      setSaveSuccessPulse(false);
      leaveAfterSaveRef.current();
      return;
    }

    setSaveSuccessPulse(true);
    saveLeaveTimerRef.current = setTimeout(() => {
      saveLeaveTimerRef.current = null;
      setSaveSuccessPulse(false);
      leaveAfterSaveRef.current();
    }, AppConfig.timing.saveConfirmMs);
  }, [reduceMotion]);

  useEffect(
    () => () => {
      if (saveLeaveTimerRef.current) clearTimeout(saveLeaveTimerRef.current);
    },
    [],
  );

  const session = useTransactionComposerSession(workplaceId, {
    accounts,
    currencyCode: workplaceCurrency,
    ...launchEditorOptions(launch),
    getRepaymentAllocation: () => getRepaymentAllocationRef.current(),
    onSuccess,
  });
  const { editor, splitState } = session;
  const { lines } = editor;

  const inboxItems = useInboxSourceRecords({
    workplaceId,
    smsRecordId: seed.sourceContext?.smsRecordId,
    journalId: seed.journalId,
    isEdit: editor.isEdit,
  });

  const { activeMode, onToggleMode, isSimpleModeDisabled, isSplitModeDisabled } =
    useJournalEntryModeState(editor, seed.editorMode);

  useEffect(() => {
    getRepaymentAllocationRef.current = () => {
      if (
        activeMode !== 'basic' ||
        editor.savedStatus === JournalStatus.POSTED ||
        editor.transactionType !== 'transfer'
      )
        return undefined;
      const isReducingPersonLine = (line: (typeof lines)[number]) => {
        const account = accounts.find(row => row.id === line.accountId);
        return (
          account &&
          peopleGroups.some(group => group.accountIds.includes(account.id)) &&
          classifyPersonDebtPosting({
            accountType: account.accountType,
            transactionType: line.transactionType,
          }) === 'reducing'
        );
      };
      const target =
        lines.find(
          line => line.transactionType === TransactionType.DEBIT && isReducingPersonLine(line),
        ) ??
        lines.find(
          line => line.transactionType === TransactionType.CREDIT && isReducingPersonLine(line),
        );
      const plan = transferOpenItemPlanRef.current;
      if (!target) return undefined;
      if (!plan || plan.targetAccountId !== target.accountId) {
        throw new Error('Review the repayment items before saving, or wait for them to load.');
      }
      return plan;
    };
  }, [activeMode, editor.savedStatus, editor.transactionType, lines, accounts, peopleGroups]);

  const personIntent = launchPersonIntent(launch);
  const isPeopleTransfer =
    launch.simpleType === 'transfer' && !!personIntent.personId && !editor.isEdit && !editor.isCopy;
  usePeopleTransferSeed({
    workplaceId,
    workplaceCurrency,
    personId:
      isPeopleTransfer && editor.transactionType === 'transfer' ? personIntent.personId : undefined,
    openItemId: personIntent.openItemId,
    amount: personIntent.amount,
    accounts,
    setLines: editor.setLines,
  });

  const {
    batchEditor,
    batchSummary,
    onContinueBatch,
    onDoneBatch: clearBatchAfterSave,
  } = useBatchJournalSession(workplaceId, workplaceCurrency, accounts);
  const { saveAll: saveBatch } = batchEditor;

  const draftFingerprint = createJournalDraftFingerprint({
    description: editor.description,
    notes: editor.notes,
    journalDate: editor.journalDate,
    journalTime: editor.journalTime,
    transactionType: editor.transactionType,
    lines: editor.lines,
    batchRows: batchEditor.rows,
  });
  const leaveGuard = useJournalEntryLeaveGuard({
    fingerprint: draftFingerprint,
    baselineReady: (!editor.isEdit && !editor.isCopy) || editor.loadState === 'loaded',
  });
  const { leaveAfterSave } = leaveGuard;
  const onDoneBatch = useCallback(() => {
    clearBatchAfterSave();
    leaveAfterSave();
  }, [clearBatchAfterSave, leaveAfterSave]);
  useEffect(() => {
    leaveAfterSaveRef.current = leaveAfterSave;
  }, [leaveAfterSave]);

  const suggestionTabType =
    activeMode === 'basic' || activeMode === 'allocation' ? editor.transactionType : undefined;
  const suggestionPage: JournalSuggestionPage =
    activeMode === 'allocation' ? 'split' : activeMode === 'expert' ? 'advanced' : 'simple';
  const { suggestions, suggestionState, loadSuggestions } = useJournalSuggestions(
    workplaceId,
    editor.description,
    suggestionTabType,
    suggestionPage,
  );

  const onSubmit = useCallback(() => {
    assertBound();
    if (
      !editor.isEdit &&
      editor.transactionType === 'expense' &&
      (activeMode === 'basic' || activeMode === 'allocation')
    ) {
      const sourceId = editor.lines.find(
        line => line.transactionType === TransactionType.CREDIT,
      )?.accountId;
      const sourceAccount = accounts.find(account => account.id === sourceId);
      if (sourceAccount?.accountType === AccountType.ASSET) {
        if (peopleLoading) {
          showErrorAlert('Wait for people to finish loading, then save again.');
          return;
        }
        if (peopleError) {
          retryPeople();
          showErrorAlert('Could not load people. Please try saving again.');
          return;
        }
        if (peopleGroups.some(person => person.accountIds.includes(sourceAccount.id))) {
          showErrorAlert('Select the person again under Paid with to record what you owe them.');
          return;
        }
      }
    }
    if (activeMode === 'batch') {
      void saveBatch();
      return;
    }
    void session.submit(activeMode === 'allocation' ? 'allocation' : 'editor');
  }, [
    accounts,
    activeMode,
    assertBound,
    editor.isEdit,
    editor.lines,
    editor.transactionType,
    peopleError,
    peopleGroups,
    peopleLoading,
    retryPeople,
    saveBatch,
    session,
  ]);

  const applyAccountToActiveLine = useCallback(
    (lineId: string, accountId: AccountId) => {
      let targetLineId = lineId;
      if (lineId === SPLIT_SOURCE_LINE_ID) {
        const sourceLine = editor.lines.find(
          line => line.transactionType === TransactionType.CREDIT,
        );
        if (!sourceLine) return;
        targetLineId = sourceLine.id;
      }

      applyJournalLineAccountSelection({
        lineId: targetLineId,
        accountId,
        accounts,
        updateLine: editor.updateLine,
      });
    },
    [accounts, editor.lines, editor.updateLine],
  );

  const {
    showAccountPicker,
    onSelectAccountRequest,
    onCloseAccountPicker,
    onAccountPickerDismiss,
    onAccountSelected,
    onCreateAccountRequest,
    onCreateAccountForTarget,
    selectableAccounts,
    selectedAccountId,
    accountPickerTitle,
  } = useJournalEntryAccountPicker({
    accounts,
    editor,
    activeMode,
    applyAccountToActiveLine,
    splitSourceAccountId: splitState.sourceAccountId,
    splitRows: splitState.splits,
    batchEditor,
  });

  const onSelectSuggestion = useCallback(
    (suggestion: JournalSuggestion) =>
      applyJournalSuggestion(editor, accounts, activeMode, suggestion),
    [editor, accounts, activeMode],
  );

  const headerTitle = useMemo(
    () => resolveJournalEntryHeaderTitle({ isEdit: editor.isEdit, isCopy: editor.isCopy }),
    [editor.isCopy, editor.isEdit],
  );

  const allocationInput = useMemo(() => {
    const fallback = {
      hasAmount: false,
      balanced: true,
      remaining: 0,
      formattedAmount: '',
      emptyLabel: null,
    };
    if (activeMode === 'allocation') {
      const currency =
        splitState.currencyContext.sourceCurrency || editor.valuationCurrency || workplaceCurrency;
      const symbol = CURRENCY_SYMBOLS[currency.trim().toUpperCase()] || currency;
      return {
        hasAmount: splitState.totals.total > 0,
        balanced: splitState.totals.remaining === 0,
        remaining: splitState.totals.remaining,
        formattedAmount: `${symbol} ${formatRoundedAmount(Math.abs(splitState.totals.remaining), splitState.precision)}`,
        emptyLabel: AppConfig.strings.transactionFlow.splitEntry.enterTotal,
      };
    }
    if (activeMode === 'expert') {
      const baseCurrency = editor.valuationCurrency || workplaceCurrency;
      const totals = getJournalComposerTotals(
        editor.lines.map(line => ({
          amount: line.amount,
          type: line.transactionType,
          exchangeRate: line.exchangeRate,
          accountCurrency: line.accountCurrency,
        })),
        baseCurrency,
      );
      return {
        hasAmount: totals.fromTotal > 0 || totals.toTotal > 0,
        balanced: totals.isBalanced,
        remaining: totals.remaining,
        formattedAmount: CurrencyFormatter.format(Math.abs(totals.remaining), workplaceCurrency),
        emptyLabel: null,
      };
    }
    return fallback;
  }, [
    activeMode,
    editor.lines,
    editor.valuationCurrency,
    splitState.currencyContext.sourceCurrency,
    splitState.precision,
    splitState.totals,
    workplaceCurrency,
  ]);

  const batchRowErrors = useMemo(
    () =>
      Object.fromEntries(
        batchEditor.rows.flatMap(row =>
          row.validationError ? [[row.id, row.validationError] as const] : [],
        ),
      ),
    [batchEditor.rows],
  );

  const assessment = useMemo(
    () =>
      buildDraftAssessment({
        activeMode,
        simpleType: editor.transactionType,
        isEdit: editor.isEdit,
        isSubmitting: editor.isSubmitting,
        validationIssues: session.validationIssues,
        splitValidation: session.splitValidation,
        savedStatus: editor.savedStatus,
        journalDate: editor.journalDate,
        journalTime: editor.journalTime,
        plannedMode: editor.plannedMode,
        allocation: allocationInput,
        batch: {
          rowCount: batchEditor.rows.length,
          rowErrors: batchRowErrors,
          submitError: batchEditor.submitError,
          isSubmitting: batchEditor.isSubmitting,
          isValid: batchEditor.isValid,
        },
      }),
    [
      activeMode,
      allocationInput,
      batchEditor.isSubmitting,
      batchEditor.isValid,
      batchEditor.rows.length,
      batchEditor.submitError,
      batchRowErrors,
      editor.isEdit,
      editor.isSubmitting,
      editor.journalDate,
      editor.journalTime,
      editor.plannedMode,
      editor.savedStatus,
      editor.transactionType,
      session.splitValidation,
      session.validationIssues,
    ],
  );

  const dispatch = useCallback(
    (action: ComposerAction): ComposerActionResult<ComposerAction> => {
      switch (action.type) {
        case 'submit':
          onSubmit();
          return;
        case 'close':
          leaveGuard.onClose();
          return;
        case 'toggleMode':
          onToggleMode(action.mode);
          return;
        case 'setDescription':
          editor.setDescription(action.value);
          return;
        case 'setDate':
          editor.setJournalDate(action.value);
          return;
        case 'setTime':
          editor.setJournalTime(action.value);
          return;
        case 'setNotes':
          editor.setNotes(action.value);
          return;
        case 'setPlannedMode':
          editor.setPlannedMode(action.mode);
          return;
        case 'setTransactionType':
          editor.setTransactionType(action.value);
          return;
        case 'selectAccountRequest':
          onSelectAccountRequest(action.lineId, action.options);
          return;
        case 'selectAccount':
          onAccountSelected(action.accountId);
          return;
        case 'closeAccountPicker':
          onCloseAccountPicker();
          return;
        case 'dismissAccountPicker':
          onAccountPickerDismiss();
          return;
        case 'createAccountRequest':
          onCreateAccountRequest(action.intent);
          return;
        case 'createAccountForTarget':
          onCreateAccountForTarget(action.target, action.intent);
          return;
        case 'selectSuggestion':
          return onSelectSuggestion(action.suggestion);
        case 'loadSuggestions':
          loadSuggestions();
          return;
        case 'quickAddPerson':
          return onQuickAddPerson(action.name, action.currencyCode);
        case 'transferOpenItemPlanChange':
          onTransferOpenItemPlanChange(action.plan as TransferOpenItemPlan | null);
          return;
        case 'continueBatch':
          onContinueBatch();
          return;
        case 'doneBatch':
          onDoneBatch();
          return;
      }
    },
    [
      editor,
      leaveGuard,
      loadSuggestions,
      onAccountPickerDismiss,
      onAccountSelected,
      onCloseAccountPicker,
      onCreateAccountForTarget,
      onCreateAccountRequest,
      onDoneBatch,
      onContinueBatch,
      onQuickAddPerson,
      onSelectAccountRequest,
      onSelectSuggestion,
      onToggleMode,
      onSubmit,
      onTransferOpenItemPlanChange,
    ],
  ) as ComposerDispatch;

  const chrome = { headerTitle };
  const state: ComposerState =
    editor.loadState === 'loading' || editor.isLoading
      ? { status: 'loading', chrome }
      : editor.loadState === 'not_found' || editor.loadState === 'error'
        ? { status: 'unavailable', chrome, reason: editor.loadState }
        : {
            status: 'editing',
            chrome,
            assessment,
            draft: {
              activeMode,
              editor,
              accounts,
              workplaceId,
              workplaceCurrency,
              valuationCurrency: editor.valuationCurrency || workplaceCurrency,
              guidedAutopilot: seed.guidedAutopilot === true,
              isSimpleModeDisabled,
              isSplitModeDisabled,
              isPeopleTransfer,
              people,
              peopleGroups,
              initialPersonId: personIntent.personId,
              initialOpenItemId: personIntent.openItemId,
              inboxItems,
              suggestions,
              suggestionState,
              showEditBanner: editor.isEdit || editor.isCopy,
              editBannerText: editor.isCopy
                ? AppConfig.strings.transactionFlow.banners.copying
                : AppConfig.strings.transactionFlow.banners.editing,
              saveSuccessPulse,
            } satisfies ComposerDraft,
            panels: {
              simple: {
                accounts,
                editor,
                guidedAutopilot: seed.guidedAutopilot === true,
                workplaceCurrency: editor.valuationCurrency || workplaceCurrency,
                workplaceId,
                peopleGroups,
                skipLastUsedTransferAccounts: isPeopleTransfer,
                initialOpenItemId: personIntent.openItemId,
              },
              split: {
                accounts,
                editor,
                workplaceCurrency: editor.valuationCurrency || workplaceCurrency,
                workplaceId,
                people,
                peopleGroups,
                initialPersonId: personIntent.personId,
                onQuickAddPerson,
              },
              advanced: {
                accounts,
                editor,
                workplaceCurrency: editor.valuationCurrency || workplaceCurrency,
                peopleGroups,
              },
              batch: {
                editor: batchEditor,
                accounts,
                workplaceCurrency,
                workplaceId,
              },
            } satisfies ComposerPanels,
            overlay: {
              accountPicker: {
                visible: showAccountPicker,
                title: accountPickerTitle,
                accounts: selectableAccounts,
                peopleGroups,
                selectedId: selectedAccountId,
              },
              batchSummary,
            },
          };

  return { state, dispatch };
}
