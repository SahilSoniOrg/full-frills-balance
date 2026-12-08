import { convergePlannedOccurrence } from '@/src/domain/sync/occurrenceConvergence';
import { plannedOccurrenceJournalId } from '@/src/domain/planned-payment/occurrenceIdentity';
import { journalPayload } from '@/src/testing/syncFixtures';
import { JournalStatus } from '@/src/types/enums';
import { asPlannedPaymentId, asWorkplaceId } from '@/src/types/ids';

test('scheduled occurrence identity is deterministic and scoped by workplace, plan, and day', () => {
  const workplace = asWorkplaceId('workplace');
  const plan = asPlannedPaymentId('plan');
  const day = 1796256000000;
  const id = plannedOccurrenceJournalId(workplace, plan, day);
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(plannedOccurrenceJournalId(workplace, plan, day)).toBe(id);
  expect(
    new Set([
      id,
      plannedOccurrenceJournalId(asWorkplaceId('other'), plan, day),
      plannedOccurrenceJournalId(workplace, asPlannedPaymentId('another'), day),
      plannedOccurrenceJournalId(workplace, plan, day + 86400000),
    ]).size,
  ).toBe(4);
});

test('equivalent posted occurrences converge and divergent entries surface', () => {
  const workplaceId = asWorkplaceId('11111111-1111-4111-8111-111111111111');
  const accepted = journalPayload('Posted', 'journal-1', workplaceId);
  const plannedPaymentId = 'plan-1' as NonNullable<typeof accepted.plannedPaymentId>;
  const withPlan = { ...accepted, plannedPaymentId };
  const line = {
    id: 'tx-1' as (typeof accepted.transactions)[number]['id'],
    accountId: 'acc-1' as (typeof accepted.transactions)[number]['accountId'],
    amount: 10,
    transactionType: 'debit' as (typeof accepted.transactions)[number]['transactionType'],
    currencyCode: 'INR',
    transactionDate: 100,
    notes: null,
    exchangeRate: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  };
  const posted = { ...withPlan, status: JournalStatus.POSTED, transactions: [line] };
  expect(convergePlannedOccurrence(posted, { ...posted, notes: 'local evidence' }).kind).toBe(
    'converged',
  );
  expect(
    convergePlannedOccurrence(posted, {
      ...posted,
      transactions: [{ ...line, amount: 99 }],
    }).kind,
  ).toBe('diverged');
});
