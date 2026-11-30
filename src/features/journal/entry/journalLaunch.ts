import {
  JournalEntryRouteParams,
  JournalEntryScreenMode,
  parseJournalEntryRouteParams,
  resolveJournalEntryScreenMode,
  toTransactionIntentSeed,
} from '@/src/features/journal/entry/journalEntryPresentation';
import type { JournalEntrySimpleType, TransactionIntentSeed } from '@/src/types/journalEntryRoute';
import type { WorkplaceId } from '@/src/types/ids';

/**
 * Canonical launch contract for the composer. Callers and tests cross this seam
 * instead of passing raw route aliases around. Every variant carries the same
 * normalized seed so the composer implementation only has one input shape.
 */
export type JournalLaunchKind =
  'new' | 'edit' | 'copy' | 'observation' | 'widget' | 'deep-link' | 'advanced' | 'batch';

export interface JournalLaunch {
  kind: JournalLaunchKind;
  /** The view the launch asks to open; shape availability may still fall back. */
  mode: JournalEntryScreenMode;
  /** Simple defaults to an expense; an explicit route type overrides it. */
  simpleType: JournalEntrySimpleType;
  seed: TransactionIntentSeed;
}

type ExpoSearchParams = Record<string, string | string[] | undefined>;

function resolveLaunchKind(
  seed: TransactionIntentSeed,
  mode: JournalEntryScreenMode,
): JournalLaunchKind {
  if (seed.copyFromJournalId) return 'copy';
  if (seed.journalId) return 'edit';

  const source = seed.sourceContext?.launchSource;
  if (
    seed.sourceContext?.smsId ||
    seed.sourceContext?.smsRecordId ||
    source === 'sms' ||
    source === 'email'
  ) {
    return 'observation';
  }
  if (source === 'widget') return 'widget';
  if (mode === 'batch') return 'batch';
  if (mode === 'expert' && seed.editorMode === 'advanced') return 'advanced';
  if (source) return 'deep-link';
  return 'new';
}

/** Normalizes a typed seed into one tagged launch without inventing new wire fields. */
export function journalLaunchFromSeed(seed: TransactionIntentSeed): JournalLaunch {
  const mode = resolveJournalEntryScreenMode(seed.editorMode);
  return {
    kind: resolveLaunchKind(seed, mode),
    mode,
    simpleType: seed.type ?? 'expense',
    seed,
  };
}

/** Route adapter: parse the legacy query contract once, then tag the launch. */
export function parseJournalLaunch(params: ExpoSearchParams): JournalLaunch {
  return journalLaunchFromSeed(toTransactionIntentSeed(parseJournalEntryRouteParams(params)));
}

/**
 * Remount identity. Only launch-scoped facts belong here: editing draft fields
 * (amount/type/accounts/date) must never change this key.
 */
export function journalLaunchIdentity(launch: JournalLaunch, workplaceId?: WorkplaceId): string {
  const seed = launch.seed;
  return [
    workplaceId ?? '',
    seed.journalId ?? '',
    seed.copyFromJournalId ?? '',
    seed.sourceContext?.smsRecordId ?? '',
    seed.sourceContext?.smsId ?? '',
    seed.sourceContext?.launchSource ?? '',
    launch.kind,
    launch.mode,
  ].join(':');
}

/** The seed is consumed by the existing editor/session hooks unchanged. */
export function launchEditorOptions(launch: JournalLaunch) {
  const { seed } = launch;
  return {
    journalId: seed.journalId,
    copyFromJournalId: seed.copyFromJournalId,
    initialMode:
      seed.editorMode === 'simple' || seed.editorMode === 'advanced' ? seed.editorMode : undefined,
    initialType: launch.simpleType,
    initialAmount: seed.amount,
    initialCurrencyCode: seed.currencyCode,
    initialDescription: seed.description,
    initialNotes: seed.notes,
    initialDate: seed.date,
    initialSourceId: seed.sourceAccountId,
    initialDestinationId: seed.destinationAccountId,
    smsId: seed.sourceContext?.smsId,
    smsRecordId: seed.sourceContext?.smsRecordId,
    launchSource: seed.sourceContext?.launchSource,
  };
}

export function launchPersonIntent(launch: JournalLaunch) {
  return {
    personId: launch.seed.personId,
    openItemId: launch.seed.openItemId,
    amount: launch.seed.amount,
  };
}

export type { JournalEntryRouteParams };
