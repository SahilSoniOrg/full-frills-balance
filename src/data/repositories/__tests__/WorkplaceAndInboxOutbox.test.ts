import { database } from '@/src/data/database/Database';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { runAccountingWriteSession } from '@/src/data/repositories/AccountingWriteSession';
import { deviceSmsInboxRepository } from '@/src/data/repositories/DeviceSmsInboxRepository';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { transactionInboxRepository } from '@/src/data/repositories/TransactionInboxRepository';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import { validateSyncActionPayload } from '@/src/services/sync/contractValidator';
import { formatSyncAggregateKey } from '@/src/services/sync/outboxContracts';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { InboxParseStatus, InboxProcessingStatus, TransactionDirection } from '@/src/types/enums';
import { asJournalId, asWorkplaceId } from '@/src/types/ids';

const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const JOURNAL_ID = asJournalId('22222222-2222-4222-8222-222222222222');

beforeEach(resetDatabase);

describe('WorkplaceRepository and TransactionInboxRepository atomic outbox staging', () => {
  it('stages workplace.update atomically on real changes and skips no-ops, creates, and rollbacks', async () => {
    const workplace = await workplaceRepository.create({
      id: WP,
      name: 'Personal',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
    });
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(0);

    const workplaceKey = formatSyncAggregateKey('workplace', WP);
    await workplaceSyncStateRepository.advanceCheckpoint(WP, 2, {
      entityRevisions: { [workplaceKey]: 4 },
    });

    await workplaceRepository.update(workplace, { name: 'Household', icon: 'home' });

    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('workplace.update');
    expect(actions[0].primaryAggregateKey).toBe(workplaceKey);
    expect(actions[0].baseRevisions).toEqual({ [workplaceKey]: 4 });
    expect(actions[0].dependencies).toEqual([]);
    expect(actions[0].auditEvents).toHaveLength(1);
    expect(actions[0].auditEvents[0].eventType).toBe('workplace.updated');
    expect(() => validateSyncActionPayload('workplace.update', actions[0].payload)).not.toThrow();
    expect((actions[0].payload as { workplace: { name: string; icon: string } }).workplace).toEqual(
      expect.objectContaining({ id: WP, name: 'Household', icon: 'home' }),
    );

    // No-op update produces no extra action
    await workplaceRepository.update(workplace, { name: 'Household', icon: 'home' });
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(1);

    // Failed expectedCurrent guard rolls back cleanly with no extra action
    await expect(
      workplaceRepository.update(
        workplace,
        { name: 'Stale' },
        { expectedCurrent: { name: 'Personal' } },
      ),
    ).rejects.toThrow('This Workplace changed');
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(1);
  });

  it('keeps device-only SMS inbox writes local and stages inbox_record.upsert on SMS dismissal', async () => {
    const now = Date.now();
    await runAccountingWriteSession(async session => {
      await deviceSmsInboxRepository.stageUpsert(
        session,
        {
          workplaceId: WP,
          channel: 'sms',
          deviceInboxId: 'device-sms-100',
          deviceSourceId: 'sms-100',
          senderAddress: 'VK-HDFCBK',
          rawBody: 'INR 500 debited from A/c XX1234',
          inputDate: now,
          inputFingerprint: 'legacy-sms-fp',
          parseStatus: InboxParseStatus.PARSED,
          parsedAmount: 500,
          parsedCurrencyCode: 'INR',
          parsedMerchant: 'Blue Tokai',
          direction: TransactionDirection.DEBIT,
          processingStatus: InboxProcessingStatus.PENDING,
          firstSeenAt: now,
          lastScannedAt: now,
        },
        { origin: 'manual', queueReview: false },
      );
    });
    // Device-only inbox capture must never enter the cloud outbox
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(0);

    const [pending] = await transactionInboxRepository.findRecentPendingSms(WP, 10);
    expect(pending).toBeDefined();

    await transactionInboxRepository.persistStatus(WP, pending.id, InboxProcessingStatus.DISMISSED);

    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('inbox_record.upsert');
    expect(actions[0].dependencies).toEqual([]);
    expect(() =>
      validateSyncActionPayload('inbox_record.upsert', actions[0].payload),
    ).not.toThrow();
    const payload = actions[0].payload as { inboxRecord: Record<string, unknown> };
    expect(payload.inboxRecord.channel).toBe('sms');
    expect(payload.inboxRecord.processingStatus).toBe(InboxProcessingStatus.DISMISSED);
    expect('rawBody' in payload.inboxRecord).toBe(false);
    expect('senderAddress' in payload.inboxRecord).toBe(false);
  });

  it('stages inbox_record.upsert for standalone voice updates and excludes email inbox rows', async () => {
    const now = Date.now();
    let voiceId = '';
    let emailId = '';
    await database.write(async () => {
      const collection = database.collections.get<TransactionInboxRecord>(
        'transaction_inbox_records',
      );
      const voice = collection.prepareCreate(row => {
        row.workplaceId = WP;
        row.channel = 'voice';
        row.deviceSourceId = 'voice-1';
        row.inputDate = now;
        row.inputFingerprint = 'voice-fp-1';
        row.parseStatus = InboxParseStatus.PARSED;
        row.parsedAmount = 300;
        row.parsedCurrencyCode = 'INR';
        row.parsedMerchant = 'Cafe';
        row.direction = TransactionDirection.DEBIT;
        row.processingStatus = InboxProcessingStatus.PENDING;
        row.firstSeenAt = now;
        row.lastScannedAt = now;
      });
      const email = collection.prepareCreate(row => {
        row.workplaceId = WP;
        row.channel = 'email';
        row.deviceSourceId = 'gmail-msg-1';
        row.senderAddress = 'alerts@bank.example';
        row.rawBody = 'raw email body';
        row.inputDate = now;
        row.inputFingerprint = 'email-fp-1';
        row.parseStatus = InboxParseStatus.PARSED;
        row.parsedAmount = 400;
        row.parsedCurrencyCode = 'INR';
        row.parsedMerchant = 'Shop';
        row.direction = TransactionDirection.DEBIT;
        row.processingStatus = InboxProcessingStatus.PENDING;
        row.firstSeenAt = now;
        row.lastScannedAt = now;
      });
      await database.batch(voice, email);
      voiceId = voice.id;
      emailId = email.id;
    });

    await transactionInboxRepository.persistStatus(WP, emailId, InboxProcessingStatus.DISMISSED);
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(0);

    await transactionInboxRepository.persistStatus(WP, voiceId, InboxProcessingStatus.DISMISSED);
    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('inbox_record.upsert');
    expect(actions[0].primaryAggregateKey).toBe(formatSyncAggregateKey('inbox_record', voiceId));
    expect(() =>
      validateSyncActionPayload('inbox_record.upsert', actions[0].payload),
    ).not.toThrow();
  });

  it('stages inbox_record.upsert with journal dependency on repairParsedSmsMerchants', async () => {
    const now = Date.now();
    let smsRecordId = '';
    await database.write(async () => {
      const collection = database.collections.get<TransactionInboxRecord>(
        'transaction_inbox_records',
      );
      const sms = collection.prepareCreate(row => {
        row.workplaceId = WP;
        row.channel = 'sms';
        row.deviceSourceId = 'sms-200';
        row.inputDate = now;
        row.inputFingerprint = 'legacy-sms-fp-2';
        row.parseStatus = InboxParseStatus.PARSED;
        row.parsedAmount = 750;
        row.parsedCurrencyCode = 'INR';
        row.parsedMerchant = 'OLD MERCHANT';
        row.direction = TransactionDirection.DEBIT;
        row.processingStatus = InboxProcessingStatus.IMPORTED;
        row.linkedJournalId = JOURNAL_ID;
        row.firstSeenAt = now;
        row.lastScannedAt = now;
      });
      await database.batch(sms);
      smsRecordId = sms.id;
    });

    const repaired = await transactionInboxRepository.repairParsedSmsMerchants(WP, [
      {
        recordId: smsRecordId,
        previousMerchant: 'OLD MERCHANT',
        correctedMerchant: 'Blue Tokai',
      },
    ]);
    expect(repaired).toBe(1);

    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('inbox_record.upsert');
    expect(actions[0].primaryAggregateKey).toBe(
      formatSyncAggregateKey('inbox_record', smsRecordId),
    );
    expect(actions[0].dependencies).toEqual([formatSyncAggregateKey('journal', JOURNAL_ID)]);
    expect(() =>
      validateSyncActionPayload('inbox_record.upsert', actions[0].payload),
    ).not.toThrow();
  });
});
