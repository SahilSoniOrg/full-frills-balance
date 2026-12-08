import { JournalStatus } from '@/src/types/enums';
import type {
  SyncJournalMetadataEmbedded,
  SyncJournalPayload,
  SyncTransactionEmbedded,
} from './records';
import { isRecord, SyncContractValidationError } from './wire';

export interface SyncOccurrenceCursorInput {
  durableNextOccurrence: number;
  acceptedNextOccurrence?: number;
  proposedNextOccurrence?: number;
}

export type SyncOccurrenceConvergence =
  | { kind: 'converged'; payload: SyncJournalPayload; redundant: boolean }
  | { kind: 'diverged'; accepted: SyncJournalPayload; proposed: SyncJournalPayload };

export function arePostedOccurrenceEntriesEquivalent(
  left: SyncJournalPayload,
  right: SyncJournalPayload,
): boolean {
  if (left.status !== JournalStatus.POSTED || right.status !== JournalStatus.POSTED) return false;
  if (left.currencyCode.trim().toUpperCase() !== right.currencyCode.trim().toUpperCase())
    return false;

  const leftEntries = left.transactions
    .filter(transaction => transaction.deletedAt === null)
    .map(financialEntryKey)
    .sort();
  const rightEntries = right.transactions
    .filter(transaction => transaction.deletedAt === null)
    .map(financialEntryKey)
    .sort();
  return (
    leftEntries.length === rightEntries.length &&
    leftEntries.every((entry, index) => entry === rightEntries[index])
  );
}

function financialEntryKey(transaction: SyncTransactionEmbedded): string {
  return JSON.stringify([
    transaction.accountId,
    transaction.amount,
    transaction.transactionType,
    transaction.currencyCode.trim().toUpperCase(),
    transaction.transactionDate,
    transaction.exchangeRate,
  ]);
}

export function isOccurrenceDiverged(
  accepted: SyncJournalPayload,
  proposed: SyncJournalPayload,
): boolean {
  if (
    accepted.id !== proposed.id ||
    accepted.plannedPaymentId === null ||
    accepted.plannedPaymentId !== proposed.plannedPaymentId
  ) {
    return true;
  }
  return (
    accepted.status === JournalStatus.POSTED &&
    proposed.status === JournalStatus.POSTED &&
    !arePostedOccurrenceEntriesEquivalent(accepted, proposed)
  );
}

export function mergeOccurrenceEvidence(
  canonical: SyncJournalPayload,
  other: SyncJournalPayload,
): SyncJournalPayload {
  return {
    ...canonical,
    description: canonical.description ?? other.description,
    notes: canonical.notes ?? other.notes,
    updatedAt: Math.max(canonical.updatedAt, other.updatedAt),
    transactions: mergeTransactions(canonical.transactions, other.transactions),
    metadata: mergeMetadata(canonical.metadata, other.metadata),
  };
}

function mergeTransactions(
  canonical: readonly SyncTransactionEmbedded[],
  other: readonly SyncTransactionEmbedded[],
): SyncTransactionEmbedded[] {
  const available = [...other].sort((left, right) =>
    transactionEvidenceKey(left).localeCompare(transactionEvidenceKey(right)),
  );

  return canonical.map(transaction => {
    const matchingIndex = available.findIndex(
      candidate =>
        transaction.deletedAt === candidate.deletedAt &&
        financialEntryKey(transaction) === financialEntryKey(candidate),
    );
    if (matchingIndex === -1) return transaction;
    const [matching] = available.splice(matchingIndex, 1);
    return {
      ...transaction,
      notes: transaction.notes ?? matching.notes,
      updatedAt: Math.max(transaction.updatedAt, matching.updatedAt),
    };
  });
}

function transactionEvidenceKey(transaction: SyncTransactionEmbedded): string {
  return JSON.stringify([
    transaction.id,
    transaction.deletedAt,
    financialEntryKey(transaction),
    transaction.notes,
    transaction.updatedAt,
    transaction.createdAt,
  ]);
}

function mergeMetadata(
  canonical: SyncJournalMetadataEmbedded | null,
  other: SyncJournalMetadataEmbedded | null,
): SyncJournalMetadataEmbedded | null {
  if (!canonical) return other;
  if (!other) return canonical;
  return {
    ...canonical,
    importSource: canonical.importSource ?? other.importSource,
    originalSmsId: canonical.originalSmsId ?? other.originalSmsId,
    metadataJson: mergeMetadataJson(canonical.metadataJson, other.metadataJson),
    referenceNumber: canonical.referenceNumber ?? other.referenceNumber,
    captureReviewState: canonical.captureReviewState ?? other.captureReviewState,
    hasHistoricalSmsEvidence: mergeHistoricalSmsEvidence(
      canonical.hasHistoricalSmsEvidence,
      other.hasHistoricalSmsEvidence,
    ),
    createdAt: Math.min(canonical.createdAt, other.createdAt),
    updatedAt: Math.max(canonical.updatedAt, other.updatedAt),
  };
}

function mergeHistoricalSmsEvidence(left: boolean | null, right: boolean | null): boolean | null {
  if (left === true || right === true) return true;
  if (left === false && right === false) return false;
  return null;
}

function mergeMetadataJson(left: string | null, right: string | null): string | null {
  if (left === null) return right;
  if (right === null) return left;
  try {
    const leftValue: unknown = JSON.parse(left);
    const rightValue: unknown = JSON.parse(right);
    return JSON.stringify(mergeEvidenceValue(leftValue, rightValue));
  } catch {
    return left;
  }
}

function mergeEvidenceValue(left: unknown, right: unknown): unknown {
  if (Array.isArray(left) && Array.isArray(right)) {
    const merged = [...left];
    for (const candidate of right) {
      const key = JSON.stringify(candidate);
      if (!merged.some(existing => JSON.stringify(existing) === key)) merged.push(candidate);
    }
    return merged;
  }
  if (isRecord(left) && isRecord(right)) {
    const merged: Record<string, unknown> = { ...left };
    for (const [key, value] of Object.entries(right)) {
      merged[key] = key in merged ? mergeEvidenceValue(merged[key], value) : value;
    }
    return merged;
  }
  return left ?? right;
}

export function convergePlannedOccurrence(
  accepted: SyncJournalPayload,
  proposed: SyncJournalPayload,
): SyncOccurrenceConvergence {
  if (isOccurrenceDiverged(accepted, proposed)) {
    return { kind: 'diverged', accepted, proposed };
  }

  const canonical = pickOccurrenceProgress(accepted, proposed);
  const other = canonical === accepted ? proposed : accepted;
  const payload = mergeOccurrenceEvidence(canonical, other);
  return {
    kind: 'converged',
    payload,
    redundant: JSON.stringify(payload) === JSON.stringify(accepted),
  };
}

function pickOccurrenceProgress(
  accepted: SyncJournalPayload,
  proposed: SyncJournalPayload,
): SyncJournalPayload {
  if (accepted.status === JournalStatus.POSTED) return accepted;
  if (proposed.status === JournalStatus.POSTED) return proposed;
  if (accepted.status === JournalStatus.SKIPPED) return accepted;
  if (proposed.status === JournalStatus.SKIPPED) return proposed;
  return accepted;
}

export function reconcileNextOccurrence({
  durableNextOccurrence,
  acceptedNextOccurrence = durableNextOccurrence,
  proposedNextOccurrence = durableNextOccurrence,
}: SyncOccurrenceCursorInput): number {
  const values = [durableNextOccurrence, acceptedNextOccurrence, proposedNextOccurrence];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0)) {
    throw new SyncContractValidationError('Invalid planned occurrence cursor');
  }
  return Math.max(acceptedNextOccurrence, proposedNextOccurrence, durableNextOccurrence);
}
