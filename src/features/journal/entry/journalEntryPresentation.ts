import { AppConfig } from '@/src/constants';
import { AccountId, JournalId, OpenItemId, PersonId } from '@/src/types/ids';
import { TabType } from '@/src/types/domainJournal';
import type { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryMode';
import type {
  JournalEntryRouteEditorMode,
  JournalEntrySimpleType,
  TransactionIntentSeed,
  TransactionIntentSeedSourceContext,
} from '@/src/types/journalEntryRoute';
export type {
  JournalEntryRouteEditorMode,
  JournalEntrySimpleType,
  TransactionIntentSeed,
  TransactionIntentSeedSourceContext,
} from '@/src/types/journalEntryRoute';

export {
  allocationStatusColor,
  buildDraftAssessment,
  isJournalEntrySubmitDisabled,
  offersPlannedChoice,
  resolveAllocationStatus,
  resolveJournalEntrySubmitLabel,
  resolveJournalEntryValidationHint,
  resolveMissingFieldTarget,
} from '@/src/features/journal/entry/draftAssessment';
export type {
  AllocationStatusTone,
  BuildDraftAssessmentInput,
  DraftAssessment,
  JournalEntryValidationIssue,
  MissingFieldTarget,
  SplitValidation,
} from '@/src/features/journal/entry/draftAssessment';

export type { JournalEntryScreenMode } from '@/src/features/journal/entry/journalEntryMode';

export type JournalEntryRouteParams = {
  mode?: JournalEntryRouteEditorMode;
  type?: JournalEntrySimpleType;
  guidedAutopilot?: boolean;
  journalId?: JournalId;
  copyFromJournalId?: JournalId;
  sourceAccountId?: AccountId;
  destinationAccountId?: AccountId;
  personId?: PersonId;
  openItemId?: OpenItemId;
  amount?: string;
  currencyCode?: string;
  description?: string;
  notes?: string;
  smsId?: string;
  smsRecordId?: string;
  initialDate?: string;
  launchSource?: string;
};

type ExpoSearchParams = Record<string, string | string[] | undefined>;

function firstString(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export function parseJournalEntryRouteParams(params: ExpoSearchParams): JournalEntryRouteParams {
  const modeRaw = firstString(params.mode);
  const mode =
    modeRaw === 'simple' || modeRaw === 'advanced' || modeRaw === 'bulk' || modeRaw === 'split'
      ? modeRaw
      : undefined;

  const typeRaw = firstString(params.type);
  const type =
    typeRaw === 'expense' || typeRaw === 'income' || typeRaw === 'transfer' ? typeRaw : undefined;

  const guidedAutopilotRaw = firstString(params.guidedAutopilot);
  const guidedAutopilot =
    guidedAutopilotRaw === 'true' || guidedAutopilotRaw === '1' ? true : undefined;
  const currencyCode = firstString(params.currencyCode)?.trim().toUpperCase();

  const sourceAccountId =
    (firstString(params.sourceAccountId) as AccountId | undefined) ||
    (firstString(params.sourceId) as AccountId | undefined);

  const destinationAccountId =
    (firstString(params.destinationAccountId) as AccountId | undefined) ||
    (firstString(params.destinationId) as AccountId | undefined);

  return {
    mode,
    type,
    ...(guidedAutopilot ? { guidedAutopilot: true } : {}),
    journalId: firstString(params.journalId) as JournalId | undefined,
    ...(firstString(params.copyJournalId)
      ? { copyFromJournalId: firstString(params.copyJournalId) as JournalId }
      : {}),
    sourceAccountId,
    destinationAccountId,
    personId: firstString(params.personId) as PersonId | undefined,
    openItemId: firstString(params.openItemId) as OpenItemId | undefined,
    amount: firstString(params.amount),
    ...(currencyCode && /^[A-Z]{3}$/.test(currencyCode) ? { currencyCode } : {}),
    description: firstString(params.description),
    notes: firstString(params.notes),
    smsId: firstString(params.smsId),
    smsRecordId: firstString(params.smsRecordId),
    initialDate: firstString(params.initialDate),
    launchSource: firstString(params.source),
  };
}

export function resolveJournalEntryScreenMode(
  routeMode?: JournalEntryRouteEditorMode,
): JournalEntryScreenMode {
  if (routeMode === 'simple') return 'basic';
  if (routeMode === 'advanced') return 'expert';
  if (routeMode === 'split') return 'allocation';
  if (routeMode === 'bulk') return 'batch';
  return 'basic';
}

export function resolveJournalEntryHeaderTitle(input: {
  isEdit: boolean;
  isCopy?: boolean;
}): string {
  if (input.isEdit) return AppConfig.strings.transactionFlow.headers.edit;
  if (input.isCopy) return AppConfig.strings.transactionFlow.headers.copy;
  return AppConfig.strings.transactionFlow.headers.new;
}

export function resolveSimpleTypeAccentColor(
  type: TabType,
  theme: { expense: string; income: string; transfer: string },
): string {
  if (type === 'expense') return theme.expense;
  if (type === 'income') return theme.income;
  return theme.transfer;
}

function pickDefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ''),
  ) as Partial<T>;
}

/** Converts the normalized legacy parser output into the canonical seed. */
export function toTransactionIntentSeed(route: JournalEntryRouteParams): TransactionIntentSeed {
  const sourceContext = pickDefined({
    launchSource: route.launchSource,
    smsId: route.smsId,
    smsRecordId: route.smsRecordId,
  }) as TransactionIntentSeedSourceContext;

  const hasSourceContext = Object.keys(sourceContext).length > 0;

  return pickDefined({
    editorMode: route.mode,
    type: route.type,
    guidedAutopilot: route.guidedAutopilot,
    journalId: route.journalId,
    copyFromJournalId: route.copyFromJournalId,
    sourceAccountId: route.sourceAccountId,
    destinationAccountId: route.destinationAccountId,
    personId: route.personId,
    openItemId: route.openItemId,
    amount: route.amount,
    currencyCode: route.currencyCode,
    description: route.description,
    notes: route.notes,
    date: route.initialDate,
    ...(hasSourceContext
      ? {
          sourceContext: {
            ...sourceContext,
          },
        }
      : {}),
  }) as TransactionIntentSeed;
}

/**
 * Parses all currently supported route aliases before creating a seed.
 * This is the compatibility boundary for deep links and old launchers.
 */
export function parseTransactionIntentSeed(
  params: Record<string, string | string[] | undefined>,
): TransactionIntentSeed {
  return toTransactionIntentSeed(parseJournalEntryRouteParams(params));
}
