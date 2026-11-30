import dayjs from 'dayjs';
import { AppConfig } from '@/src/constants';
import { JournalStatus } from '@/src/types/enums';
import type { TabType } from '@/src/types/domainJournal';
import type {
  PostingPlanValidationIssue,
  TransactionDomainIssue,
} from '@/src/types/domainTransaction';
import type { SplitValidationError } from '@/src/services/journal/splitJournalHelpers';
import type { PlannedJournalMode } from '@/src/services/journal/journalDomainService';
import type { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryMode';

export type JournalEntryValidationIssue = TransactionDomainIssue | PostingPlanValidationIssue;
export type SplitValidation = { valid: true } | { valid: false; error: SplitValidationError };
export type AllocationStatusTone = 'neutral' | 'even' | 'over';
export type MissingFieldTarget = 'amount' | 'source' | 'destination';

/**
 * Everything the composer chrome needs to know about the current draft.
 * This is the only place submit labels, disabled state, hints, focus targets,
 * planned-choice visibility, allocation status and batch row errors are derived.
 */
export interface DraftAssessment {
  submit: {
    label: string;
    disabled: boolean;
    hint: string | null;
    focusTarget: MissingFieldTarget;
    offersPlannedChoice: boolean;
    effectiveLabel: string;
    isSubmitting: boolean;
  };
  allocation: { label: string | null; tone: AllocationStatusTone };
  batch: {
    rowErrors: Readonly<Record<string, string>>;
    submitError: string | null;
    disabled: boolean;
    label: string;
    isSubmitting: boolean;
  };
}

export interface BuildDraftAssessmentInput {
  activeMode: JournalEntryScreenMode;
  simpleType: TabType;
  isEdit: boolean;
  isSubmitting: boolean;
  validationIssues: readonly JournalEntryValidationIssue[];
  splitValidation?: SplitValidation;
  savedStatus?: JournalStatus;
  journalDate: string;
  journalTime?: string;
  plannedMode?: PlannedJournalMode;
  allocation: {
    hasAmount: boolean;
    balanced: boolean;
    remaining: number;
    formattedAmount: string;
    emptyLabel: string | null;
  };
  batch: {
    rowCount: number;
    rowErrors: Readonly<Record<string, string>>;
    submitError: string | null;
    isSubmitting: boolean;
    isValid: boolean;
  };
}

export function resolveJournalEntrySubmitLabel(input: {
  activeMode: JournalEntryScreenMode;
  simpleType: string;
  isEdit: boolean;
  isSubmitting: boolean;
}): string {
  if (input.activeMode === 'allocation') {
    return input.isSubmitting
      ? AppConfig.strings.transactionFlow.saving
      : AppConfig.strings.transactionFlow.splitEntry.save;
  }
  if (input.activeMode === 'basic') {
    return input.isSubmitting
      ? AppConfig.strings.transactionFlow.saving
      : input.isEdit
        ? AppConfig.strings.common.saveChanges
        : AppConfig.strings.transactionFlow.save(input.simpleType);
  }

  if (input.isSubmitting) {
    return input.isEdit
      ? AppConfig.strings.advancedEntry.updating
      : AppConfig.strings.advancedEntry.creating;
  }

  return input.isEdit
    ? AppConfig.strings.advancedEntry.updateJournal
    : AppConfig.strings.advancedEntry.createJournal;
}

export function isJournalEntrySubmitDisabled(input: {
  activeMode: JournalEntryScreenMode;
  validationIssues: readonly JournalEntryValidationIssue[];
  splitValidation?: SplitValidation;
}): boolean {
  return (
    input.validationIssues.length > 0 ||
    (input.activeMode === 'allocation' && input.splitValidation?.valid === false)
  );
}

function resolveValidationIssueHint(
  issue: JournalEntryValidationIssue,
  simpleType?: TabType,
): string | null {
  const strings = AppConfig.strings.transactionFlow.validation;

  switch (issue.code) {
    case 'missing_amount':
      return strings.missingAmount;
    case 'invalid_amount':
      return strings.invalidAmount;
    case 'missing_source_account':
      return simpleType
        ? strings.missingSourceAccountByType[simpleType]
        : strings.missingSourceAccount;
    case 'missing_destination_account':
      return simpleType
        ? strings.missingDestinationAccountByType[simpleType]
        : strings.missingDestinationAccount;
    case 'missing_allocation_account':
      return strings.missingAllocationAccount;
    case 'invalid_allocation_amount':
      return strings.invalidAllocationAmount;
    case 'allocation_sum_mismatch':
      return strings.allocationSumMismatch;
    case 'missing_description':
      return strings.missingDescription;
    case 'missing_date':
    case 'invalid_date':
      return strings.invalidDate;
    case 'missing_currency':
      return strings.missingCurrency;
    case 'too_few_lines':
      return strings.tooFewLines;
    case 'missing_account':
      return strings.missingAccount;
    case 'unknown_account':
      return strings.unknownAccount;
    case 'duplicate_line_id':
      return strings.duplicateLine;
    case 'missing_debit':
      return strings.missingDebit;
    case 'missing_credit':
      return strings.missingCredit;
    case 'missing_exchange_rate':
      return strings.missingExchangeRate;
    case 'invalid_exchange_rate':
      return strings.invalidExchangeRate;
    case 'account_metadata_mismatch':
      return strings.accountMetadataMismatch;
    case 'unbalanced':
      return strings.unbalanced;
    default:
      return null;
  }
}

function resolveSplitValidationHint(error: SplitValidationError): string {
  return AppConfig.strings.transactionFlow.splitEntry.validation[error];
}

/** Resolves the first actionable explanation for a disabled submit action. */
export function resolveJournalEntryValidationHint(input: {
  activeMode: JournalEntryScreenMode;
  simpleType?: TabType;
  validationIssues: readonly JournalEntryValidationIssue[];
  splitValidation?: SplitValidation;
}): string | null {
  if (input.activeMode === 'batch') return null;

  if (input.activeMode === 'allocation') {
    if (input.splitValidation?.valid === false) {
      return resolveSplitValidationHint(input.splitValidation.error);
    }
  }

  for (const issue of input.validationIssues) {
    const hint = resolveValidationIssueHint(
      issue,
      input.activeMode === 'basic' ? input.simpleType : undefined,
    );
    if (hint) return hint;
  }

  return null;
}

export function resolveAllocationStatus(input: {
  hasAmount: boolean;
  balanced: boolean;
  remaining: number;
  formattedAmount: string;
  emptyLabel: string | null;
}): { label: string | null; tone: AllocationStatusTone } {
  const strings = AppConfig.strings.transactionFlow.splitEntry;
  if (!input.hasAmount) return { label: input.emptyLabel, tone: 'neutral' };
  if (input.balanced) return { label: strings.remainingZero, tone: 'even' };
  if (input.remaining > 0) {
    return { label: strings.remainingPositive(input.formattedAmount), tone: 'neutral' };
  }
  return { label: strings.remainingNegative(input.formattedAmount), tone: 'over' };
}

export function allocationStatusColor(
  tone: AllocationStatusTone,
  theme: { error: string; primary: string; textSecondary: string },
): string {
  if (tone === 'over') return theme.error;
  if (tone === 'even') return theme.primary;
  return theme.textSecondary;
}

/**
 * Whether the save bar offers the planned choice. Simple, split and advanced share it;
 * batch shows it per row instead. Edits only convert posted journals.
 */
export function offersPlannedChoice(params: {
  activeMode: JournalEntryScreenMode;
  isEdit: boolean;
  savedStatus?: JournalStatus;
  journalDate: string;
  journalTime?: string;
}): boolean {
  return (
    params.activeMode !== 'batch' &&
    (!params.isEdit || params.savedStatus === JournalStatus.POSTED) &&
    dayjs(`${params.journalDate}T${params.journalTime || '00:00'}`).isAfter(dayjs())
  );
}

/** Field Save should point at when tapped disabled; matches the first issue the hint names. */
export function resolveMissingFieldTarget(
  issues: readonly JournalEntryValidationIssue[],
): MissingFieldTarget {
  const code = issues[0]?.code;
  if (code === 'missing_amount' || code === 'invalid_amount') return 'amount';
  return code === 'missing_source_account' ? 'source' : 'destination';
}

export function buildDraftAssessment(input: BuildDraftAssessmentInput): DraftAssessment {
  const isBatch = input.activeMode === 'batch';
  const validation = {
    activeMode: input.activeMode,
    simpleType: input.simpleType,
    validationIssues: input.validationIssues,
    splitValidation: input.splitValidation,
  };
  const disabled = isJournalEntrySubmitDisabled(validation);
  const plansAhead = input.plannedMode !== 'post';

  const batchLabel = `Post ${input.batch.rowCount} transactions`;
  const label = isBatch
    ? batchLabel
    : resolveJournalEntrySubmitLabel({
        activeMode: input.activeMode,
        simpleType: input.simpleType,
        isEdit: input.isEdit,
        isSubmitting: input.isSubmitting,
      });
  const plannedChoice = offersPlannedChoice({
    activeMode: input.activeMode,
    isEdit: input.isEdit,
    savedStatus: input.savedStatus,
    journalDate: input.journalDate,
    journalTime: input.journalTime,
  });

  return {
    submit: {
      label,
      disabled,
      // Batch uses per-row validation, never a footer requirement hint.
      hint: isBatch ? null : disabled ? resolveJournalEntryValidationHint(validation) : null,
      focusTarget: resolveMissingFieldTarget(input.validationIssues),
      offersPlannedChoice: plannedChoice,
      effectiveLabel:
        plannedChoice && plansAhead && !input.isSubmitting
          ? input.isEdit
            ? 'Convert to planned'
            : 'Save as planned'
          : label,
      isSubmitting: input.isSubmitting,
    },
    allocation: resolveAllocationStatus(input.allocation),
    batch: {
      rowErrors: input.batch.rowErrors,
      submitError: input.batch.submitError,
      disabled: input.batch.isSubmitting || !input.batch.isValid,
      label: batchLabel,
      isSubmitting: input.batch.isSubmitting,
    },
  };
}
