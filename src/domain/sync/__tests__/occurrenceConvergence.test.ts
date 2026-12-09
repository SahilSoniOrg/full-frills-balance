import { JournalStatus, TransactionType } from '@/src/types/enums';
import type { SyncJournalPayload } from '../records';
import { convergePlannedOccurrence, reconcileNextOccurrence } from '../occurrenceConvergence';

function journal(
  status: JournalStatus,
  transactionAmount = 500,
  hasHistoricalSmsEvidence: boolean | null = null,
  journalDate = 100,
): SyncJournalPayload {
  return {
    id: 'journal-1' as SyncJournalPayload['id'],
    workplaceId: '44444444-4444-4444-8444-444444444444' as SyncJournalPayload['workplaceId'],
    journalDate,
    description: null,
    notes: null,
    currencyCode: 'INR',
    status,
    originalJournalId: null,
    reversingJournalId: null,
    plannedPaymentId: 'payment-1' as NonNullable<SyncJournalPayload['plannedPaymentId']>,
    totalAmount: transactionAmount,
    transactionCount: 1,
    displayType: 'EXPENSE' as SyncJournalPayload['displayType'],
    createdAt: 1,
    updatedAt: 2,
    deletedAt: null,
    transactions: [
      {
        id: 'transaction-1' as SyncJournalPayload['transactions'][number]['id'],
        accountId: 'account-1' as SyncJournalPayload['transactions'][number]['accountId'],
        amount: transactionAmount,
        transactionType: TransactionType.DEBIT,
        currencyCode: 'INR',
        transactionDate: journalDate,
        notes: null,
        exchangeRate: null,
        createdAt: 1,
        updatedAt: 2,
        deletedAt: null,
      },
    ],
    metadata: {
      id: 'metadata-1',
      importSource: null,
      originalSmsId: null,
      metadataJson: null,
      referenceNumber: null,
      captureReviewState: null,
      hasHistoricalSmsEvidence,
      createdAt: 1,
      updatedAt: 2,
    },
  };
}

test('converges planned and skipped occurrence state while preserving evidence', () => {
  const result = convergePlannedOccurrence(
    journal(JournalStatus.PLANNED),
    journal(JournalStatus.SKIPPED, 500, true),
  );

  expect(result.kind).toBe('converged');
  if (result.kind === 'converged') {
    expect(result.payload.status).toBe(JournalStatus.SKIPPED);
    expect(result.payload.metadata?.hasHistoricalSmsEvidence).toBe(true);
  }
});

test('late generated PLANNED copy cannot revert POSTED or SKIPPED occurrence (PLAN-01, PLAN-04)', () => {
  const postedVsPlanned = convergePlannedOccurrence(
    journal(JournalStatus.POSTED, 500),
    journal(JournalStatus.PLANNED, 500),
  );
  expect(postedVsPlanned.kind).toBe('converged');
  if (postedVsPlanned.kind === 'converged') {
    expect(postedVsPlanned.payload.status).toBe(JournalStatus.POSTED);
  }

  const skippedVsPlanned = convergePlannedOccurrence(
    journal(JournalStatus.SKIPPED, 500),
    journal(JournalStatus.PLANNED, 500),
  );
  expect(skippedVsPlanned.kind).toBe('converged');
  if (skippedVsPlanned.kind === 'converged') {
    expect(skippedVsPlanned.payload.status).toBe(JournalStatus.SKIPPED);
  }
});

test('diverges when two devices post the same occurrence with different financial entries (PLAN-03)', () => {
  const result = convergePlannedOccurrence(
    journal(JournalStatus.POSTED, 500),
    journal(JournalStatus.POSTED, 750),
  );
  expect(result.kind).toBe('diverged');
});

test('compares posted financial entries via converge and reconciles the highest occurrence cursor', () => {
  const equivalent = convergePlannedOccurrence(
    journal(JournalStatus.POSTED),
    journal(JournalStatus.POSTED),
  );
  expect(equivalent.kind).toBe('converged');

  const differentAmount = convergePlannedOccurrence(
    journal(JournalStatus.POSTED),
    journal(JournalStatus.POSTED, 600),
  );
  expect(differentAmount.kind).toBe('diverged');

  expect(
    reconcileNextOccurrence({
      durableNextOccurrence: 100,
      acceptedNextOccurrence: 300,
      proposedNextOccurrence: 200,
    }),
  ).toBe(300);
  // Cursor cannot move backward when proposed is behind durable.
  expect(
    reconcileNextOccurrence({
      durableNextOccurrence: 400,
      acceptedNextOccurrence: 300,
      proposedNextOccurrence: 200,
    }),
  ).toBe(400);
});

test('merges duplicate transaction evidence one-to-one regardless of device ordering (PLAN-02)', () => {
  const baseTransaction = journal(JournalStatus.POSTED).transactions[0];
  const transaction = (id: string, notes: string | null) => ({
    ...baseTransaction,
    id: id as typeof baseTransaction.id,
    notes,
  });
  const left = {
    ...journal(JournalStatus.POSTED),
    totalAmount: baseTransaction.amount * 2,
    transactionCount: 2,
    transactions: [transaction('canonical-1', null), transaction('canonical-2', null)],
  };
  const right = {
    ...journal(JournalStatus.POSTED),
    totalAmount: baseTransaction.amount * 2,
    transactionCount: 2,
    transactions: [transaction('peer-2', 'second note'), transaction('peer-1', 'first note')],
  };
  const mergedNotes = (first: SyncJournalPayload, second: SyncJournalPayload) => {
    const result = convergePlannedOccurrence(first, second);
    expect(result.kind).toBe('converged');
    return result.kind === 'converged'
      ? result.payload.transactions.map(entry => entry.notes).sort()
      : [];
  };

  expect(mergedNotes(left, right)).toEqual(['first note', 'second note']);
  expect(mergedNotes(right, left)).toEqual(['first note', 'second note']);
});

test('converges identical posted occurrences across DST boundary dates and diverges when transactionDate differs (PLAN-06)', () => {
  // Spring-forward (2026-03-08) and fall-back (2026-11-01) DST boundary dates.
  const springForward = Date.UTC(2026, 2, 8, 0, 0, 0);
  const fallBack = Date.UTC(2026, 10, 1, 0, 0, 0);

  for (const scheduledDate of [springForward, fallBack]) {
    const left = {
      ...journal(JournalStatus.POSTED, 1500, true, scheduledDate),
      updatedAt: scheduledDate + 60_000,
    };
    const right = {
      ...journal(JournalStatus.POSTED, 1500, false, scheduledDate),
      updatedAt: scheduledDate + 3_600_000,
    };
    const result = convergePlannedOccurrence(left, right);
    expect(result.kind).toBe('converged');
    if (result.kind === 'converged') {
      expect(result.payload.status).toBe(JournalStatus.POSTED);
      expect(result.payload.metadata?.hasHistoricalSmsEvidence).toBe(true);
    }
  }

  // Different transactionDate on the same occurrence must diverge rather than silently merge.
  const shifted = convergePlannedOccurrence(
    journal(JournalStatus.POSTED, 1500, true, springForward),
    journal(JournalStatus.POSTED, 1500, false, springForward + 7 * 3_600_000),
  );
  expect(shifted.kind).toBe('diverged');
});
