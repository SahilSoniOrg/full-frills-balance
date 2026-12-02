import { useAccounts, type CreateAccountIntent } from '@/src/components/account-selection';
import { AppConfig, getCopyCatalog } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import type { AccountFields, PlainInboxRecord } from '@/src/types/plainDtos';
import type { JournalSuggestion } from '@/src/types/journalSuggestions';
import { useJournalEditor } from '@/src/features/journal/entry/hooks/useJournalEditor';
import {
  JournalEntryAccountPickerRequestOptions,
  useJournalEntryAccountPicker,
  type JournalAccountCreateTarget,
} from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import {
  applyJournalLineAccountSelection,
  resolveExpensePersonSourceBlock,
} from '@/src/features/journal/entry/journalEntryAccountPickerPolicy';
import type { AutopilotAppliedAccount } from '@/src/features/journal/entry/components/useSimpleFormExpansion';
import {
  JournalEntryScreenMode,
  parseTransactionIntentSeed,
} from '@/src/features/journal/entry/journalEntryPresentation';
import { useJournalEntryModeState } from '@/src/features/journal/entry/hooks/useJournalEntryModeState';
import { usePeopleTransferSeed } from '@/src/features/journal/entry/hooks/usePeopleTransferSeed';
import { createJournalDraftFingerprint } from '@/src/features/journal/entry/hooks/journalDraftFingerprint';
import { useConfirmUnsavedChanges } from '@/src/hooks/useConfirmUnsavedChanges';
import { useTransactionComposerSession } from '@/src/features/journal/entry/hooks/useTransactionComposerSession';
import { useBatchJournalSession } from '@/src/features/journal/entry/hooks/useBatchJournalSession';
import type { useBulkJournalEditor } from '@/src/features/journal/entry/hooks/useBulkJournalEditor';
import type { SavedJournalSummary } from '@/src/features/journal/entry/types/bulkJournal';
import { applyJournalSuggestion } from '@/src/features/journal/entry/hooks/applyJournalSuggestion';
import {
  JournalSuggestionState,
  JournalSuggestionPage,
  useJournalSuggestions,
} from '@/src/features/journal/hooks/useJournalSuggestions';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { JournalStatus, TransactionType } from '@/src/types/enums';
import { SPLIT_SOURCE_LINE_ID } from '@/src/services/journal/splitJournalHelpers';
import { useBoundWorkplaceSaveGate } from '@/src/navigation/boundWorkplace';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useInboxSourceRecords } from '@/src/features/journal/entry/hooks/useInboxSourceRecords';
import { createPersonWithReceivable, peopleReadService } from '@/src/services/people';
import { classifyPersonDebtPosting } from '@/src/domain/people';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';
import type { SplitParticipant } from '@/src/features/journal/entry/components/SplitPeopleParticipantsBar';
import type { OpenItemId, PersonId } from '@/src/types/ids';
import { useObservable } from '@/src/hooks/useObservable';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useLocalSearchParams } from 'expo-router';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface JournalEntryShell {
  editor: ReturnType<typeof useJournalEditor>;
  guidedAutopilot: boolean;
  splitState: ReturnType<typeof useTransactionComposerSession>['splitState'];
  validationIssues: ReturnType<typeof useTransactionComposerSession>['validationIssues'];
  splitValidation: ReturnType<typeof useTransactionComposerSession>['splitValidation'];
  onSubmit: () => void;
  accounts: ReturnType<typeof useAccounts>['accounts'];
  activeMode: JournalEntryScreenMode;
  onToggleMode: (mode: JournalEntryScreenMode) => void;
  isLoading: boolean;
  loadState: ReturnType<typeof useJournalEditor>['loadState'];
  headerTitle: string;
  showEditBanner: boolean;
  editBannerText: string;
  showAccountPicker: boolean;
  onCloseAccountPicker: () => void;
  onAccountPickerDismiss: () => void;
  onClose: () => void;
  onSelectAccountRequest: (
    lineId: string,
    options?: JournalEntryAccountPickerRequestOptions,
  ) => void;
  onAccountSelected: (accountId: AccountId) => void;
  selectedAccountId?: AccountId;
  selectableAccounts: AccountFields[];
  accountPickerTitle: string;
  isSimpleModeDisabled: boolean;
  isSplitModeDisabled: boolean;
  onCreateAccountRequest: (intent: CreateAccountIntent) => void;
  onCreateAccountForTarget: (
    target: JournalAccountCreateTarget,
    intent: CreateAccountIntent,
  ) => void;
  suggestions: JournalSuggestion[];
  suggestionState: JournalSuggestionState;
  onSelectSuggestion: (suggestion: JournalSuggestion) => AutopilotAppliedAccount | undefined;
  loadSuggestions: () => void;
  workplaceCurrency: string;
  workplaceId: WorkplaceId;
  batchEditor: ReturnType<typeof useBulkJournalEditor>;
  batchSummary: { count: number; items: SavedJournalSummary[] } | null;
  onContinueBatch: () => void;
  onDoneBatch: () => void;
  /** True briefly after a successful save so the CTA can pulse before leave. */
  saveSuccessPulse: boolean;
  inboxItems: PlainInboxRecord[];
  people: SplitParticipant[];
  peopleGroups: PersonPickerGroup[];
  peopleLoading: boolean;
  initialPersonId?: PersonId;
  isPeopleTransfer: boolean;
  initialOpenItemId?: OpenItemId;
  onQuickAddPerson: (
    name: string,
    currencyCode?: string,
  ) => Promise<Pick<AccountFields, 'id' | 'name' | 'accountType' | 'currencyCode'>>;
  onTransferOpenItemPlanChange: (
    plan: {
      personId: PersonId;
      targetAccountId: AccountId;
      allocationMode: 'fifo' | 'pick';
      allocations: readonly { openItemId: OpenItemId; amount: number }[];
    } | null,
  ) => void;
}

export function useJournalEntryShell(): JournalEntryShell {
  const { copyTone } = useCopyTone();
  const params = useLocalSearchParams();
  const seed = parseTransactionIntentSeed(params);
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
  const personAccountIds = useMemo(
    () => new Set(peopleGroups.flatMap(group => group.accountIds)),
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
      return {
        id: account.id,
        name: account.name,
        accountType: account.accountType,
        currencyCode: account.currencyCode,
      };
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
    journalId: seed.journalId,
    copyFromJournalId: seed.copyFromJournalId,
    initialMode:
      seed.editorMode === 'bulk' || seed.editorMode === 'split' ? undefined : seed.editorMode,
    initialType: seed.type,
    initialAmount: seed.amount,
    initialCurrencyCode: seed.currencyCode,
    initialDescription: seed.description,
    initialNotes: seed.notes,
    smsId: seed.sourceContext?.smsId,
    smsRecordId: seed.sourceContext?.smsRecordId,
    launchSource: seed.sourceContext?.launchSource,
    initialDate: seed.date,
    initialSourceId: seed.sourceAccountId,
    initialDestinationId: seed.destinationAccountId,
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

  const isPeopleTransfer =
    seed.type === 'transfer' && !!seed.personId && !editor.isEdit && !editor.isCopy;
  usePeopleTransferSeed({
    workplaceId,
    workplaceCurrency,
    personId: isPeopleTransfer && editor.transactionType === 'transfer' ? seed.personId : undefined,
    openItemId: seed.openItemId,
    amount: seed.amount,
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
  const leaveGuard = useConfirmUnsavedChanges({
    fingerprint: draftFingerprint,
    baselineReady: (!editor.isEdit && !editor.isCopy) || editor.loadState === 'loaded',
    title: 'Discard journal entry?',
  });
  const { leaveWithoutPrompt } = leaveGuard;
  const leaveAfterSave = useCallback(
    () => leaveWithoutPrompt(AppNavigation.back),
    [leaveWithoutPrompt],
  );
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
    const blockExpenseSource = (
      block: ReturnType<typeof resolveExpensePersonSourceBlock>,
    ): boolean => {
      switch (block) {
        case 'wait_people':
          showErrorAlert('Wait for people to finish loading, then save again.');
          return true;
        case 'retry_people':
          retryPeople();
          showErrorAlert('Could not load people. Please try saving again.');
          return true;
        case 'reselect_person':
          showErrorAlert('Select the person again under Paid with to record what you owe them.');
          return true;
        default:
          return false;
      }
    };
    if (
      !editor.isEdit &&
      editor.transactionType === 'expense' &&
      (activeMode === 'basic' || activeMode === 'allocation')
    ) {
      const block = resolveExpensePersonSourceBlock({
        lines: editor.lines,
        accounts,
        peopleGroups,
        peopleLoading,
        peopleError,
      });
      if (blockExpenseSource(block)) return;
    }
    if (activeMode === 'batch') {
      for (const row of batchEditor.rows) {
        if (row.transactionType !== 'expense') continue;
        const block = resolveExpensePersonSourceBlock({
          lines: [{ accountId: row.sourceId, transactionType: TransactionType.CREDIT }],
          accounts,
          peopleGroups,
          peopleLoading,
          peopleError,
        });
        if (blockExpenseSource(block)) return;
      }
      void saveBatch();
      return;
    }
    void session.submit(activeMode === 'allocation' ? 'allocation' : 'editor');
  }, [
    accounts,
    activeMode,
    assertBound,
    batchEditor.rows,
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
    personAccountIds,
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

  const { headers, banners } = getCopyCatalog(copyTone).ui.transactionFlow;
  const headerTitle = editor.isEdit ? headers.edit : editor.isCopy ? headers.copy : headers.new;

  return {
    editor,
    inboxItems,
    people,
    peopleGroups,
    peopleLoading,
    initialPersonId: seed.personId,
    isPeopleTransfer,
    initialOpenItemId: seed.openItemId,
    onQuickAddPerson,
    onTransferOpenItemPlanChange,
    guidedAutopilot: seed.guidedAutopilot === true,
    splitState,
    validationIssues: session.validationIssues,
    splitValidation: session.splitValidation,
    onSubmit,
    accounts,
    activeMode,
    onToggleMode,
    isLoading: editor.isLoading,
    loadState: editor.loadState,
    headerTitle,
    showEditBanner: editor.isEdit || editor.isCopy,
    editBannerText: editor.isCopy ? banners.copying : banners.editing,
    showAccountPicker,
    onCloseAccountPicker,
    onAccountPickerDismiss,
    onClose: leaveGuard.onBack,
    onSelectAccountRequest,
    onAccountSelected,
    selectedAccountId,
    selectableAccounts,
    accountPickerTitle,
    isSimpleModeDisabled,
    isSplitModeDisabled,
    onCreateAccountRequest,
    onCreateAccountForTarget,
    suggestions,
    suggestionState,
    onSelectSuggestion,
    loadSuggestions,
    workplaceCurrency,
    workplaceId,
    batchEditor,
    batchSummary,
    onContinueBatch,
    onDoneBatch,
    saveSuccessPulse,
  };
}
