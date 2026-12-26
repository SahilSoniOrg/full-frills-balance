import { MetadataKeys } from '@/src/constants/ledger-constants';
import { database } from '@/src/data/database/Database';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { runAccountingWriteSession } from '@/src/data/repositories/AccountingWriteSession';
import { personQueryRepository } from '@/src/data/repositories/people/PersonQueryRepository';
import { personWriteRepository } from '@/src/data/repositories/people/PersonWriteRepository';
import { auditRepository } from '@/src/data/repositories/AuditRepository';
import { journalCaptureQueries } from '@/src/data/repositories/journal/JournalCaptureQueries';
import { journalPersistenceRepository } from '@/src/data/repositories/journal/JournalPersistenceRepository';
import { journalQueryRepository } from '@/src/data/repositories/journal/journalQueryRepository';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import {
  readCaptureMetadata,
  withCaptureMetadata,
} from '@/src/domain/transaction-intelligence/captureMetadata';
import { registerAuditHandlers } from '@/src/services/audit-handlers';
import { revertEntry } from '@/src/services/audit-service';
import { attachCaptureJournalToPlannedOccurrence } from '@/src/services/planned-payment/plannedPaymentPlanAttach';
import { normalizeToStartOfDay } from '@/src/services/planned-payment/plannedPaymentRecurrence';
import { resetDatabase } from '@/src/testing/resetDatabase';
import {
  AccountType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionType,
} from '@/src/types/enums';
import { asPlannedPaymentId, type AccountId, type WorkplaceId } from '@/src/types/ids';
import { parseJSONRecord } from '@/src/utils/serialization';
import { Q } from '@nozbe/watermelondb';

const WP = 'wp-plan-attach' as WorkplaceId;

registerAuditHandlers();

describe('planned payment plan attach', () => {
  let cashId: AccountId;
  let rentId: AccountId;
  let uncategorizedId: AccountId;
  let liabilityId: AccountId;
  const occurrenceDay = normalizeToStartOfDay(new Date(2026, 10, 10).getTime());

  beforeEach(async () => {
    await resetDatabase();
    cashId = (
      await accountWriteRepository.create({
        name: 'Checking',
        accountType: AccountType.ASSET,
        currencyCode: 'USD',
        workplaceId: WP,
      })
    ).id;
    rentId = (
      await accountWriteRepository.create({
        name: 'Rent',
        accountType: AccountType.EXPENSE,
        currencyCode: 'USD',
        workplaceId: WP,
      })
    ).id;
    uncategorizedId = (
      await accountWriteRepository.create({
        name: 'Uncategorized Expense',
        accountType: AccountType.EXPENSE,
        currencyCode: 'USD',
        workplaceId: WP,
      })
    ).id;
    liabilityId = (
      await accountWriteRepository.create({
        name: 'Credit card',
        accountType: AccountType.LIABILITY,
        currencyCode: 'USD',
        workplaceId: WP,
      })
    ).id;
  }, 15_000);

  async function createPlan(toAccountId: AccountId, name = 'Rent') {
    return plannedPaymentRepository.create(WP, {
      name,
      amount: 100,
      currencyCode: 'USD',
      fromAccountId: cashId,
      toAccountId,
      intervalN: 1,
      intervalType: PlannedPaymentInterval.MONTHLY,
      startDate: occurrenceDay,
      nextOccurrence: occurrenceDay,
      status: PlannedPaymentStatus.ACTIVE,
      isAutoPost: false,
    });
  }

  async function createPlannedJournal(plannedPaymentId: string, categoryAccountId = rentId) {
    const { journal } = await journalPersistenceRepository.put(
      {
        journalDate: occurrenceDay,
        description: 'Rent',
        currencyCode: 'USD',
        status: JournalStatus.PLANNED,
        plannedPaymentId: asPlannedPaymentId(plannedPaymentId),
        transactions: [
          { accountId: cashId, amount: 100, transactionType: TransactionType.CREDIT },
          { accountId: categoryAccountId, amount: 100, transactionType: TransactionType.DEBIT },
        ],
      },
      WP,
      { undoable: false },
    );
    return journal;
  }

  async function createCaptureJournal(options?: {
    categoryAccountId?: AccountId;
    origin?: 'uncategorized' | 'user' | 'default';
    description?: string;
    confirmedAt?: number;
  }) {
    const categoryAccountId = options?.categoryAccountId ?? uncategorizedId;
    const origin = options?.origin ?? 'uncategorized';
    const capture = withCaptureMetadata(undefined, {
      version: 1,
      merchant: 'Landlord',
      economicKind: 'expense',
      reviewState: 'needs_categorization',
      allocations: [
        {
          accountId: categoryAccountId,
          amount: 100,
          transactionType: TransactionType.DEBIT,
          currencyCode: 'USD',
          origin,
          confirmedAt: options?.confirmedAt,
        },
      ],
      uncategorizedAccountIds: [uncategorizedId],
      sources: [{ channel: 'sms', sourceId: 'sms-1', occurredAt: occurrenceDay + 3_600_000 }],
    });
    const { journal } = await journalPersistenceRepository.put(
      {
        journalDate: occurrenceDay + 3_600_000,
        description: options?.description ?? 'Landlord',
        currencyCode: 'USD',
        status: JournalStatus.POSTED,
        transactions: [
          { accountId: cashId, amount: 100, transactionType: TransactionType.CREDIT },
          { accountId: categoryAccountId, amount: 100, transactionType: TransactionType.DEBIT },
        ],
        metadata: { importSource: 'sms', metadataJson: capture },
      },
      WP,
      { source: 'system', undoable: false },
    );
    return journal;
  }

  async function metadataFor(journalId: string) {
    const [row] = await database.collections
      .get<JournalMetadata>('journal_metadata')
      .query(Q.where('journal_id', journalId), Q.where('workplace_id', WP))
      .fetch();
    return row;
  }

  it('upgrades Uncategorized, claims the occurrence, and retires the PLANNED journal', async () => {
    const payment = await createPlan(rentId);
    const planned = await createPlannedJournal(payment.id);
    const capture = await createCaptureJournal();

    const result = await attachCaptureJournalToPlannedOccurrence(WP, {
      captureJournalId: capture.id,
      plannedPaymentId: payment.id,
      plannedJournalId: planned.id,
      occurrenceDay,
    });

    expect(result.upgraded).toBe(true);
    expect(capture.plannedPaymentId).toBe(payment.id);
    expect(capture.description).toBe('Rent');

    const meta = await metadataFor(capture.id);
    const parsed = parseJSONRecord(meta.metadataJson);
    expect(parsed[MetadataKeys.ORIGINAL_PLANNED_DATE]).toBe(occurrenceDay);
    const captureMeta = readCaptureMetadata(meta.metadataJson);
    expect(captureMeta).toMatchObject({
      merchant: 'Landlord',
      reviewState: 'confirmed',
      sources: [{ sourceId: 'sms-1' }],
      allocations: [{ accountId: rentId, origin: 'system', confirmedAt: expect.any(Number) }],
    });

    const retired = await journalQueryRepository.findWithDeleted(WP, planned.id);
    expect(retired?.deletedAt).toBeTruthy();
    expect(
      await database.collections
        .get<Journal>('journals')
        .query(
          Q.where('planned_payment_id', payment.id),
          Q.where('deleted_at', Q.eq(null)),
          Q.where('status', JournalStatus.PLANNED),
        )
        .fetchCount(),
    ).toBe(0);

    expect(await journalCaptureQueries.countNeedsCategorization(WP)).toBe(0);

    const logs = await auditRepository.findByEntity('journal', capture.id, WP);
    const attachLog = logs.find(log => log.eventType === 'journal.planned_payment_attached')!;
    expect(attachLog.canRevert).toBe(true);
    expect(attachLog.source).toBe('evidence_driven');
  });

  it('attaches without rewriting a user-categorized capture journal', async () => {
    const payment = await createPlan(rentId);
    const planned = await createPlannedJournal(payment.id);
    const capture = await createCaptureJournal({
      categoryAccountId: rentId,
      origin: 'user',
      confirmedAt: 42,
      description: 'My rent note',
    });

    const result = await attachCaptureJournalToPlannedOccurrence(WP, {
      captureJournalId: capture.id,
      plannedPaymentId: payment.id,
      plannedJournalId: planned.id,
      occurrenceDay,
    });

    expect(result.upgraded).toBe(false);
    expect(capture.description).toBe('My rent note');
    expect(capture.plannedPaymentId).toBe(payment.id);
    const meta = await metadataFor(capture.id);
    expect(parseJSONRecord(meta.metadataJson)[MetadataKeys.ORIGINAL_PLANNED_DATE]).toBe(
      occurrenceDay,
    );
    expect((await journalQueryRepository.findWithDeleted(WP, planned.id))?.deletedAt).toBeTruthy();
    const captureMeta = readCaptureMetadata(meta.metadataJson);
    expect(captureMeta?.allocations).toEqual([
      expect.objectContaining({ accountId: rentId, origin: 'user', confirmedAt: 42 }),
    ]);
  });

  it('refuses structural conflicts unless confirmed, and never rewrites lines', async () => {
    const payment = await createPlan(liabilityId, 'Card payment');
    const planned = await journalPersistenceRepository.put(
      {
        journalDate: occurrenceDay,
        description: 'Card payment',
        currencyCode: 'USD',
        status: JournalStatus.PLANNED,
        plannedPaymentId: payment.id,
        transactions: [
          { accountId: cashId, amount: 100, transactionType: TransactionType.CREDIT },
          { accountId: liabilityId, amount: 100, transactionType: TransactionType.DEBIT },
        ],
      },
      WP,
      { undoable: false },
    );
    const capture = await createCaptureJournal();

    await expect(
      attachCaptureJournalToPlannedOccurrence(WP, {
        captureJournalId: capture.id,
        plannedPaymentId: payment.id,
        plannedJournalId: planned.journal.id,
        occurrenceDay,
      }),
    ).rejects.toThrow(/asset or liability/i);

    const result = await attachCaptureJournalToPlannedOccurrence(WP, {
      captureJournalId: capture.id,
      plannedPaymentId: payment.id,
      plannedJournalId: planned.journal.id,
      occurrenceDay,
      confirmStructuralConflict: true,
    });
    expect(result.upgraded).toBe(false);
    const captureMeta = readCaptureMetadata((await metadataFor(capture.id)).metadataJson);
    expect(captureMeta?.allocations[0].accountId).toBe(uncategorizedId);
  });

  it('undo restores link, lines, description, review, and the retired PLANNED journal', async () => {
    const payment = await createPlan(rentId);
    const planned = await createPlannedJournal(payment.id);
    const capture = await createCaptureJournal();

    await attachCaptureJournalToPlannedOccurrence(WP, {
      captureJournalId: capture.id,
      plannedPaymentId: payment.id,
      plannedJournalId: planned.id,
      occurrenceDay,
    });

    const attachLog = (await auditRepository.findByEntity('journal', capture.id, WP)).find(
      log => log.eventType === 'journal.planned_payment_attached',
    )!;
    const undo = await revertEntry(attachLog.id, WP);
    expect(undo).toEqual({ success: true });

    const restoredCapture = await journalQueryRepository.find(WP, capture.id);
    const restoredPlanned = await journalQueryRepository.find(WP, planned.id);
    expect(restoredCapture?.plannedPaymentId).toBeFalsy();
    expect(restoredCapture?.description).toBe('Landlord');
    expect(restoredPlanned?.deletedAt).toBeFalsy();
    expect(restoredPlanned?.status).toBe(JournalStatus.PLANNED);

    const captureMeta = readCaptureMetadata((await metadataFor(capture.id)).metadataJson);
    expect(captureMeta).toMatchObject({
      reviewState: 'needs_categorization',
      allocations: [{ accountId: uncategorizedId, origin: 'uncategorized' }],
      sources: [{ sourceId: 'sms-1' }],
    });
    const parsed = parseJSONRecord((await metadataFor(capture.id)).metadataJson);
    expect(parsed[MetadataKeys.ORIGINAL_PLANNED_DATE]).toBeUndefined();
  });

  it('keeps repayment allocations from an undone attach inactive through delete and restore', async () => {
    const receivableId = (
      await accountWriteRepository.create({
        name: 'Receivable',
        accountType: AccountType.ASSET,
        currencyCode: 'USD',
        workplaceId: WP,
      })
    ).id;
    const person = await runAccountingWriteSession(session =>
      personWriteRepository.createPersonInSession(session, WP, { name: 'Ada' }),
    );
    await runAccountingWriteSession(session =>
      personWriteRepository.linkAccountInSession(session, WP, person.id, receivableId),
    );
    const origin = await journalPersistenceRepository.put(
      {
        journalDate: occurrenceDay - 86_400_000,
        currencyCode: 'USD',
        transactions: [
          { accountId: receivableId, amount: 100, transactionType: TransactionType.DEBIT },
          { accountId: cashId, amount: 100, transactionType: TransactionType.CREDIT },
        ],
      },
      WP,
    );
    const [item] = await personQueryRepository.listOpenItems(WP, {
      originatingJournalId: origin.journal.id,
    });
    const payment = await createPlan(rentId);
    const planned = await createPlannedJournal(payment.id);
    const capture = await journalPersistenceRepository.put(
      {
        journalDate: occurrenceDay + 3_600_000,
        currencyCode: 'USD',
        status: JournalStatus.POSTED,
        transactions: [
          { accountId: receivableId, amount: 60, transactionType: TransactionType.CREDIT },
          { accountId: cashId, amount: 60, transactionType: TransactionType.DEBIT },
        ],
      },
      WP,
    );

    await attachCaptureJournalToPlannedOccurrence(WP, {
      captureJournalId: capture.journal.id,
      plannedPaymentId: payment.id,
      plannedJournalId: planned.id,
      occurrenceDay,
    });
    const activeAfterAttach = await personQueryRepository.listSettlementAllocations(WP, {
      settlementJournalId: capture.journal.id,
      activeOnly: true,
    });
    expect(activeAfterAttach).toHaveLength(1);
    expect(activeAfterAttach[0].openItemId).toBe(item.id);

    const attachLog = (await auditRepository.findByEntity('journal', capture.journal.id, WP)).find(
      log => log.eventType === 'journal.planned_payment_attached',
    )!;
    expect(attachLog.parsedChanges?.after?.createdSettlementAllocationIds).toEqual([
      activeAfterAttach[0].id,
    ]);
    expect(await revertEntry(attachLog.id, WP)).toEqual({ success: true });
    expect(
      await personQueryRepository.listSettlementAllocations(WP, {
        settlementJournalId: capture.journal.id,
        activeOnly: true,
      }),
    ).toHaveLength(0);
    expect(
      (await personQueryRepository.listSettlementAllocations(WP, { openItemId: item.id }))[0]
        .isActive,
    ).toBe(false);

    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    const { undoToken } = await journalPersistenceRepository
      .bulkDelete(WP, [capture.journal.id])
      .finally(() => clock.mockRestore());
    await journalPersistenceRepository.bulkRestore(WP, undoToken);
    expect(await journalQueryRepository.find(WP, capture.journal.id)).toBeTruthy();
    expect(
      await personQueryRepository.listSettlementAllocations(WP, {
        settlementJournalId: capture.journal.id,
        activeOnly: true,
      }),
    ).toHaveLength(0);
  });
});
