import type { CreateAccountIntent } from '@/src/components/account-selection';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';
import type { AutopilotAppliedAccount } from '@/src/features/journal/entry/components/useSimpleFormExpansion';
import type { SplitParticipant } from '@/src/features/journal/entry/components/SplitPeopleParticipantsBar';
import type {
  JournalAccountCreateTarget,
  JournalEntryAccountPickerRequestOptions,
} from '@/src/features/journal/entry/hooks/useJournalEntryAccountPicker';
import type { useBulkJournalEditor } from '@/src/features/journal/entry/hooks/useBulkJournalEditor';
import type { useJournalEditor } from '@/src/features/journal/entry/hooks/useJournalEditor';
import type { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryPresentation';
import type { DraftAssessment } from '@/src/features/journal/entry/draftAssessment';
import type { JournalSuggestion } from '@/src/types/journalSuggestions';
import type { AccountFields, PlainInboxRecord } from '@/src/types/plainDtos';
import type { JournalSuggestionState } from '@/src/features/journal/hooks/useJournalSuggestions';
import type { PlannedJournalMode } from '@/src/services/journal/journalDomainService';
import type { SavedJournalSummary } from '@/src/features/journal/entry/types/bulkJournal';
import type { TabType } from '@/src/types/domainJournal';
import type { AccountId, OpenItemId, PersonId, WorkplaceId } from '@/src/types/ids';

type Editor = ReturnType<typeof useJournalEditor>;

/**
 * The single editor projection shared by the composer view and its mode panels.
 * Panels declare narrower Picks of this type; no panel receives the session bag.
 */
export type ComposerEditorModel = Pick<
  Editor,
  | 'isGuidedMode'
  | 'setIsGuidedMode'
  | 'transactionType'
  | 'setTransactionType'
  | 'isEdit'
  | 'isCopy'
  | 'valuationCurrency'
  | 'loadState'
  | 'lines'
  | 'setLines'
  | 'description'
  | 'setDescription'
  | 'notes'
  | 'setNotes'
  | 'journalDate'
  | 'setJournalDate'
  | 'journalTime'
  | 'setJournalTime'
  | 'plannedMode'
  | 'setPlannedMode'
  | 'savedStatus'
  | 'isSubmitting'
  | 'addLine'
  | 'removeLine'
  | 'updateLine'
  | 'updateLines'
  | 'fetchRatesForLines'
  | 'rateFetchStates'
  | 'getLineIdByRole'
>;

export type SimplePanelEditor = Pick<
  ComposerEditorModel,
  | 'isEdit'
  | 'savedStatus'
  | 'isGuidedMode'
  | 'transactionType'
  | 'valuationCurrency'
  | 'lines'
  | 'updateLines'
  | 'journalDate'
  | 'setTransactionType'
  | 'setLines'
  | 'updateLine'
  | 'journalTime'
  | 'description'
  | 'setDescription'
  | 'setNotes'
  | 'isSubmitting'
  | 'getLineIdByRole'
>;

export type SplitPanelEditor = Pick<
  ComposerEditorModel,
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
  | 'rateFetchStates'
  | 'valuationCurrency'
>;

export type AdvancedPanelEditor = Pick<
  ComposerEditorModel,
  | 'lines'
  | 'addLine'
  | 'removeLine'
  | 'updateLine'
  | 'updateLines'
  | 'fetchRatesForLines'
  | 'valuationCurrency'
  | 'journalDate'
  | 'rateFetchStates'
  | 'transactionType'
>;

export type BatchPanelEditor = Pick<
  ReturnType<typeof useBulkJournalEditor>,
  | 'rows'
  | 'submitError'
  | 'addRow'
  | 'removeRow'
  | 'clearRows'
  | 'rowActions'
  | 'swapRowAccounts'
  | 'refreshRowRate'
  | 'isAtMaxRows'
  | 'isValid'
  | 'isSubmitting'
>;

export interface ComposerPanels {
  simple: {
    accounts: AccountFields[];
    editor: SimplePanelEditor;
    guidedAutopilot: boolean;
    workplaceCurrency: string;
    workplaceId: WorkplaceId;
    peopleGroups: readonly PersonPickerGroup[];
    skipLastUsedTransferAccounts: boolean;
    initialOpenItemId?: OpenItemId;
  };
  split: {
    accounts: AccountFields[];
    editor: SplitPanelEditor;
    workplaceCurrency: string;
    workplaceId: WorkplaceId;
    people: SplitParticipant[];
    peopleGroups: readonly PersonPickerGroup[];
    initialPersonId?: PersonId;
    onQuickAddPerson: (name: string, currencyCode?: string) => Promise<AccountId>;
  };
  advanced: {
    accounts: AccountFields[];
    editor: AdvancedPanelEditor;
    workplaceCurrency: string;
    peopleGroups: readonly PersonPickerGroup[];
  };
  batch: {
    editor: BatchPanelEditor;
    accounts: AccountFields[];
    workplaceCurrency: string;
    workplaceId: WorkplaceId;
  };
}

export interface ComposerDraft {
  activeMode: JournalEntryScreenMode;
  editor: ComposerEditorModel;
  accounts: ComposerDraftAccounts;
  workplaceId: WorkplaceId;
  workplaceCurrency: string;
  valuationCurrency: string;
  guidedAutopilot: boolean;
  isSimpleModeDisabled: boolean;
  isSplitModeDisabled: boolean;
  isPeopleTransfer: boolean;
  people: SplitParticipant[];
  peopleGroups: readonly PersonPickerGroup[];
  initialPersonId?: PersonId;
  initialOpenItemId?: OpenItemId;
  inboxItems: PlainInboxRecord[];
  suggestions: JournalSuggestion[];
  suggestionState: JournalSuggestionState;
  showEditBanner: boolean;
  editBannerText: string;
  saveSuccessPulse: boolean;
}

type ComposerDraftAccounts = AccountFields[];

export interface ComposerOverlay {
  accountPicker: {
    visible: boolean;
    title: string;
    accounts: ComposerDraftAccounts;
    peopleGroups: readonly PersonPickerGroup[];
    selectedId?: AccountId;
  };
  batchSummary: { count: number; items: SavedJournalSummary[] } | null;
}

export interface ComposerChrome {
  headerTitle: string;
}

export type ComposerState =
  | { status: 'loading'; chrome: ComposerChrome }
  | { status: 'unavailable'; chrome: ComposerChrome; reason: 'not_found' | 'error' }
  | {
      status: 'editing';
      chrome: ComposerChrome;
      draft: ComposerDraft;
      assessment: DraftAssessment;
      panels: ComposerPanels;
      overlay: ComposerOverlay;
    };

export type TransferOpenItemPlan = {
  personId: PersonId;
  targetAccountId: AccountId;
  allocationMode: 'fifo' | 'pick';
  allocations: readonly { openItemId: OpenItemId; amount: number }[];
};

export type ComposerAction =
  | { type: 'submit' }
  | { type: 'close' }
  | { type: 'toggleMode'; mode: JournalEntryScreenMode }
  | { type: 'setDescription'; value: string }
  | { type: 'setDate'; value: string }
  | { type: 'setTime'; value: string }
  | { type: 'setNotes'; value: string }
  | { type: 'setPlannedMode'; mode: PlannedJournalMode }
  | { type: 'setTransactionType'; value: TabType }
  | {
      type: 'selectAccountRequest';
      lineId: string;
      options?: JournalEntryAccountPickerRequestOptions;
    }
  | { type: 'selectAccount'; accountId: AccountId }
  | { type: 'closeAccountPicker' }
  | { type: 'dismissAccountPicker' }
  | { type: 'createAccountRequest'; intent: CreateAccountIntent }
  | {
      type: 'createAccountForTarget';
      target: JournalAccountCreateTarget;
      intent: CreateAccountIntent;
    }
  | { type: 'selectSuggestion'; suggestion: JournalSuggestion }
  | { type: 'loadSuggestions' }
  | { type: 'quickAddPerson'; name: string; currencyCode?: string }
  | { type: 'transferOpenItemPlanChange'; plan: TransferOpenItemPlan | null }
  | { type: 'continueBatch' }
  | { type: 'doneBatch' };

/** A few actions are queries from a caller's perspective and return a value. */
export type ComposerActionResult<A extends ComposerAction> = A extends { type: 'selectSuggestion' }
  ? AutopilotAppliedAccount | undefined
  : A extends { type: 'quickAddPerson' }
    ? Promise<AccountId>
    : void;

export type ComposerDispatch = <A extends ComposerAction>(action: A) => ComposerActionResult<A>;

export interface ComposerResult {
  state: ComposerState;
  dispatch: ComposerDispatch;
}
