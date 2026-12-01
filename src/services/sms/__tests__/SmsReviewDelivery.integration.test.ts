import { firstValueFrom } from 'rxjs';
import { database } from '@/src/data/database/Database';
import DeviceSmsInboxRecord from '@/src/data/models/DeviceSmsInboxRecord';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import { transactionInboxRepository } from '@/src/data/repositories/TransactionInboxRepository';
import { deviceSmsInboxRepository } from '@/src/data/repositories/DeviceSmsInboxRepository';
import { saveAccountMatcher } from '@/src/services/accounts/accountMatcherCommands';
import { notificationService } from '@/src/services/notification/NotificationService';
import { workplaceService } from '@/src/services/WorkplaceService';
import { preferences } from '@/src/services/preferences';
import { SmsReviewNotificationService } from '../SmsReviewNotificationService';
import * as recognitionRefresh from '../refreshSmsRecognition';
import { smsSyncPipeline } from '../pipeline/smsSyncPipeline';
import { smsService } from '@/src/services/sms-service';
import { smsPrivacyService } from '../SmsPrivacyService';
import { exportRepository } from '@/src/data/repositories/ExportRepository';
import { mapSmsJournalMetadataDisplay } from '@/src/services/journal/journalDetailsHelpers';
import { InboxProcessingStatus } from '@/src/types/enums';
import { AccountId } from '@/src/types/ids';
import { smsMessageFromFixture } from '@/src/testing/smsFixtures';
import {
  resetSmsTestDb,
  seedSmsTestAccounts,
  seedExpenseJournal,
  SMS_TEST_WORKPLACE as A,
  SMS_TEST_WORKPLACE_B as B,
} from '@/src/testing/smsTestHarness';

jest.mock('@/src/services/analytics');
jest.mock('@/src/services/notification/NotificationService', () => {
  let reviewVisible = false;
  let reviewRecordId: string | undefined;
  return {
    SMS_REVIEW_NOTIFICATION_TYPE: 'sms_transaction_needs_review',
    notificationService: {
      reconcileSmsReviews: jest.fn().mockResolvedValue(undefined),
      canDeliverSmsReview: jest.fn().mockResolvedValue(true),
      deliverSmsReview: jest.fn().mockResolvedValue(true),
      setSmsReviewVisible: jest.fn((visible: boolean, recordId?: string) => {
        reviewVisible = visible;
        reviewRecordId = recordId;
      }),
      isSmsReviewForegroundSuppressed: jest.fn(
        (recordId?: string) =>
          reviewVisible || (recordId !== undefined && reviewRecordId === recordId),
      ),
      __resetReviewVisibility: () => {
        reviewVisible = false;
        reviewRecordId = undefined;
      },
    },
  };
});
const deliver = jest.mocked(notificationService.deliverSmsReview);
const message = (id = 'one', offset = 0) =>
  smsMessageFromFixture('swiggyNoRef', {
    id,
    date: 1_700_000_000_000 + offset,
    body: 'INR 500 spent on Card XX1234 at SWIGGY on 07-Mar.',
  });
let service: SmsReviewNotificationService;
beforeEach(async () => {
  await resetSmsTestDb();
  service = new SmsReviewNotificationService();
  (notificationService as { __resetReviewVisibility?: () => void }).__resetReviewVisibility?.();
  deliver.mockReset().mockResolvedValue(true);
  jest.mocked(notificationService.canDeliverSmsReview).mockResolvedValue(true);
  preferences.device.update({
    areSmsReviewNotificationsEnabled: true,
    showSmsNotificationDetails: false,
  });
  preferences.update({ isPrivacyMode: false });
  preferences.workplace.clear();
  jest.spyOn(recognitionRefresh, 'recognitionRefreshState').mockReturnValue({
    value: 'ready',
  } as ReturnType<typeof recognitionRefresh.recognitionRefreshState>);
  preferences.device.setAppLockEnabled(false);
  jest.spyOn(preferences, 'loadPreferences').mockResolvedValue(preferences.getSnapshot());
});
afterEach(() => jest.restoreAllMocks());
const capture = (id = 'one', origin: 'arrival' | 'catch_up' | 'initial' | 'manual' = 'arrival') =>
  smsSyncPipeline.scanMessages(A, [message(id)], undefined, { origin });

it('queues a review alert for the transaction in a batch forwarded by Shortcuts', async () => {
  const bankText = message('shortcut-bank');
  const unrelatedText = {
    ...bankText,
    id: 'shortcut-chat',
    address: '',
    body: 'I sent 4 photos yesterday.',
  };
  await smsSyncPipeline.scanMessages(A, [unrelatedText, bankText], undefined, {
    origin: 'shortcut',
  });
  await service.flush();

  expect(await deviceSmsInboxRepository.findBySourceIds([unrelatedText.id])).toHaveLength(0);
  const [record] = await deviceSmsInboxRepository.findBySourceIds([bankText.id]);
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(deliver.mock.calls[0][2]).toMatchObject({ inboxRecordId: record.id, workplaceId: A });
});

it('coalesces a burst and drains changes requested during an active delivery pass', async () => {
  const reconcile = jest.mocked(notificationService.reconcileSmsReviews);
  reconcile.mockClear();
  let startPass = () => {};
  let releasePass = () => {};
  const started = new Promise<void>(resolve => {
    startPass = resolve;
  });
  const released = new Promise<void>(resolve => {
    releasePass = resolve;
  });
  reconcile.mockImplementationOnce(async () => {
    startPass();
    await released;
  });

  const first = service.flush();
  const burst = Array.from({ length: 10 }, () => service.flush());
  await started;
  const duringDelivery = Array.from({ length: 10 }, () => service.flush());
  releasePass();
  await Promise.all([first, ...burst, ...duringDelivery]);

  expect(reconcile).toHaveBeenCalledTimes(2);
  await service.flush();
  expect(reconcile).toHaveBeenCalledTimes(3);
});

it('tells held messages to check the account without adding private SMS details', async () => {
  await capture('held-account');
  const [device] = await deviceSmsInboxRepository.findBySourceIds(['held-account']);
  const states = JSON.parse(device.reviewStatesJson);
  states[A].recognition = {
    status: 'recognized',
    accountIds: ['account-id-only'],
    matcherIds: ['matcher-id-only'],
    hold: 'contradictory',
  };
  await database.write(async () => {
    await device.update(record => {
      record.reviewStatesJson = JSON.stringify(states);
    });
  });

  await service.flush();

  expect(deliver.mock.calls[0][1]).toBe('Check the account before posting this SMS transaction.');
  expect(deliver.mock.calls[0][2].hasDetails).toBe(false);
  expect(deliver.mock.calls[0][1]).not.toContain(message().body);
});

it('does not expose account suggestions while matcher refresh is pending', async () => {
  const { cashId, expenseId } = await seedSmsTestAccounts(A);
  preferences.device.update({ showSmsNotificationDetails: true });
  await capture('legacy-hints');
  const [device] = await deviceSmsInboxRepository.findBySourceIds(['legacy-hints']);
  const states = JSON.parse(device.reviewStatesJson);
  states[A].suggestedSourceAccountId = cashId;
  states[A].suggestedCategoryAccountId = expenseId;
  states[A].recognition = { status: 'recognized', accountIds: [cashId], hold: 'contradictory' };
  await database.write(async () => {
    await device.update(record => {
      record.reviewStatesJson = JSON.stringify(states);
    });
  });
  jest.mocked(recognitionRefresh.recognitionRefreshState).mockReturnValue({
    value: 'failed',
  } as ReturnType<typeof recognitionRefresh.recognitionRefreshState>);

  await service.flush();

  expect(deliver.mock.calls[0][1]).not.toContain('Cash');
  expect(deliver.mock.calls[0][1]).not.toContain('Food');
  expect(deliver.mock.calls[0][1]).not.toContain('Check the account');
});

it('retains a refresh requested during a failing delivery pass', async () => {
  const reconcile = jest.mocked(notificationService.reconcileSmsReviews);
  reconcile.mockClear();
  reconcile.mockImplementationOnce(async () => {
    void service.refresh();
    throw new Error('Transient reconciliation failure');
  });

  await service.flush();
  expect(reconcile).toHaveBeenCalledTimes(2);
});

it.each([InboxProcessingStatus.IMPORTED, InboxProcessingStatus.AUTO_POSTED] as const)(
  'retains the source for journal details and explicit backups after %s and privacy maintenance',
  async disposition => {
    await capture();
    const [source] = await transactionInboxRepository.findByDeviceSourceIds(A, ['one']);
    const { cashId, expenseId } = await seedSmsTestAccounts(A);
    const journal = await seedExpenseJournal({
      cashId,
      expenseId,
      amount: 500,
      description: 'Lunch',
      journalDate: message().date,
    });
    await transactionInboxRepository.persistLink(A, source.id, journal.id, disposition);
    await smsPrivacyService.cleanupLegacyContent(true);
    const [linked] = await smsService.findAllByLinkedJournalId(A, journal.id);
    expect(mapSmsJournalMetadataDisplay({ inboxRecord: linked })).toMatchObject({
      sender: message().address,
      rawBody: message().body,
      inboxRecordId: source.id,
    });
    const [copy] = await database
      .get<TransactionInboxRecord>('transaction_inbox_records')
      .query()
      .fetch();
    expect(copy.rawBody).toBeFalsy();
    expect(copy.senderAddress).toBeFalsy();
    const columns = [
      'id',
      'channel',
      'device_source_id',
      'sender_address',
      'raw_body',
      'workplace_id',
    ];
    expect(await exportRepository.fetchOrmTable('transaction_inbox_records', columns, A)).toEqual([
      expect.objectContaining({ senderAddress: message().address, rawBody: message().body }),
    ]);
    expect(await exportRepository.fetchOrmTable('transaction_inbox_records', columns, B)).toEqual(
      [],
    );
    await service.flush();
    expect(deliver).not.toHaveBeenCalled();
  },
);

it.each(['manual', 'initial'] as const)('keeps %s history silent', async origin => {
  await capture('one', origin);
  await service.flush();
  expect(deliver).not.toHaveBeenCalled();
  expect(await deviceSmsInboxRepository.pendingNotifications()).toHaveLength(0);
});

it('suppresses captured reviews when notifications are disabled on this device', async () => {
  await capture();
  preferences.device.update({ areSmsReviewNotificationsEnabled: false });

  await service.flush();

  expect(deliver).not.toHaveBeenCalled();
  const callback = jest.mocked(notificationService.reconcileSmsReviews).mock.calls.at(-1)![0];
  await expect(
    callback({ type: 'sms_transaction_needs_review', inboxRecordId: 'one' }, 'sms-review:one'),
  ).resolves.toBe(false);
});

it('removes unsafe previews before startup gates open without delivering pending work', async () => {
  await capture();
  preferences.device.update({ showSmsNotificationDetails: true });
  preferences.device.setAppLockEnabled(true);
  await service.reconcilePrivacy();
  const callback = jest.mocked(notificationService.reconcileSmsReviews).mock.calls.at(-1)![0];
  const intent = { type: 'sms_transaction_needs_review' as const, inboxRecordId: 'one' };
  expect(await callback({ ...intent, hasDetails: true }, 'alert')).toBe(false);
  expect(await callback({ ...intent, hasDetails: false }, 'alert')).toBe(true);
  expect(await callback({ ...intent, inboxRecordId: '' }, 'legacy')).toBe(false);
  expect(deliver).not.toHaveBeenCalled();
  expect(await deviceSmsInboxRepository.pendingNotifications()).toHaveLength(1);
});

it('persists failed delivery and retries with the same OS identity without rescanning or creating a journal', async () => {
  await capture();
  deliver.mockRejectedValueOnce(new Error('OS temporarily unavailable'));
  await expect(service.flush()).rejects.toThrow('OS temporarily unavailable');
  expect(await deviceSmsInboxRepository.pendingNotifications()).toHaveLength(1);
  await service.flush();
  expect(deliver).toHaveBeenCalledTimes(2);
  expect(deliver.mock.calls[0][0]).toBe(deliver.mock.calls[1][0]);
  expect(await deviceSmsInboxRepository.pendingNotifications()).toHaveLength(0);
  expect(
    await database.get<TransactionInboxRecord>('transaction_inbox_records').query().fetchCount(),
  ).toBe(0);
});

it('keeps an outbox item pending while OS notifications are blocked, then delivers after access returns', async () => {
  await capture();
  jest.mocked(notificationService.canDeliverSmsReview).mockResolvedValue(false);
  await service.flush();
  expect(await deviceSmsInboxRepository.pendingNotifications()).toHaveLength(1);
  jest.mocked(notificationService.canDeliverSmsReview).mockResolvedValue(true);
  await service.flush();
  expect(deliver).toHaveBeenCalledTimes(1);
});

it('coalesces redeliveries without collapsing separate purchases outside the delivery window', async () => {
  await smsSyncPipeline.scanMessages(
    A,
    [message('one'), message('again', 1000), message('later', 6 * 60 * 60 * 1000)],
    undefined,
    { origin: 'arrival' },
  );
  expect(
    await database.get<DeviceSmsInboxRecord>('device_sms_inbox_records').query().fetchCount(),
  ).toBe(2);
  expect(await transactionInboxRepository.findByDeviceSourceIds(A, ['one', 'again'])).toHaveLength(
    1,
  );
  await service.flush();
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(deliver.mock.calls[0][3]).toBe('2 transactions to review');
});

it('groups a catch-up batch and places only opaque review identities in its payload', async () => {
  await smsSyncPipeline.scanMessages(
    A,
    [message('one'), message('later', 6 * 60 * 60 * 1000)],
    undefined,
    { origin: 'catch_up' },
  );
  await service.flush();
  expect(deliver).toHaveBeenCalledTimes(1);
  expect(deliver.mock.calls[0][2]).toEqual(
    expect.objectContaining({ workplaceId: A, grouped: true, hasDetails: false }),
  );
  expect(deliver.mock.calls[0][2]).not.toHaveProperty('amount');
});

it('uses singular wording for a catch-up batch with one transaction', async () => {
  await capture('one', 'catch_up');
  await service.flush();
  expect(deliver.mock.calls[0][3]).toBe('1 transaction to review');
  expect(deliver.mock.calls[0][2]).toMatchObject({ grouped: true, hasDetails: false });
});

it('puts an opted-in amount in the title without adding details to the routing payload', async () => {
  jest.spyOn(workplaceService, 'getCurrency').mockResolvedValue('INR');
  preferences.device.update({ showSmsNotificationDetails: true });
  await capture();
  await service.flush();
  expect(deliver.mock.calls[0][3]).toMatch(/₹.*spent/);
  expect(deliver.mock.calls[0][4]).toBe('expense');
  expect(deliver.mock.calls[0][1]).toContain('Tap to review and log.');
  expect(deliver.mock.calls[0][2].hasDetails).toBe(true);
  expect(deliver.mock.calls[0][2]).not.toHaveProperty('amount');
});

it.each(['default', 'privacy', 'lock'] as const)(
  'uses a generic preview under %s protection',
  async protection => {
    preferences.device.update({ showSmsNotificationDetails: protection !== 'default' });
    preferences.update({ isPrivacyMode: protection === 'privacy' });
    preferences.device.setAppLockEnabled(protection === 'lock');
    await capture();
    await service.flush();
    expect(deliver.mock.calls[0][1]).toBe('Open the app to review and log this SMS transaction.');
    expect(deliver.mock.calls[0][3]).toBe('Transaction to review');
    expect(deliver.mock.calls[0][2].hasDetails).toBe(false);
    expect(deliver.mock.calls[0][4]).toBe('neutral');
  },
);

it('does not alert again while the inbox or that SMS composer is visible', async () => {
  await capture();
  const [record] = await deviceSmsInboxRepository.pendingNotifications();
  notificationService.setSmsReviewVisible(false, record.id);
  await service.flush();
  expect(deliver).not.toHaveBeenCalled();
  expect((await deviceSmsInboxRepository.find(record.id))?.notificationState).toBe('suppressed');
});

it('shares pending SMS across workplaces and creates a copy only when consumed', async () => {
  await capture();
  const recordsB = await firstValueFrom(transactionInboxRepository.observeInbox(B, 25));
  const recordsA = await transactionInboxRepository.findByDeviceSourceIds(A, ['one']);
  expect(recordsB[0].id).toBe(recordsA[0].id);
  expect(
    await database.get<TransactionInboxRecord>('transaction_inbox_records').query().fetchCount(),
  ).toBe(0);
  const { cashId, expenseId } = await seedSmsTestAccounts(A);
  const journal = await seedExpenseJournal({
    cashId,
    expenseId,
    amount: 500,
    description: 'Lunch',
    journalDate: message().date,
  });
  await transactionInboxRepository.persistLink(
    A,
    recordsA[0].id,
    journal.id,
    InboxProcessingStatus.IMPORTED,
  );
  const updatedB = await firstValueFrom(transactionInboxRepository.observeInbox(B, 25));
  expect(updatedB[0].processingStatus).toBe(InboxProcessingStatus.PENDING);
  expect(updatedB[0].consumedWorkplaces?.map(workplace => workplace.workplaceId)).toEqual([A]);
  expect(updatedB[0].rawBody).toBe(message().body);
  await service.flush();
  expect(deliver).not.toHaveBeenCalled();
});

it('includes recognized account suggestions in review notifications while capture is disabled', async () => {
  const { cashId } = await seedSmsTestAccounts(A);
  await saveAccountMatcher(A, {
    accountId: cashId as AccountId,
    definition: { version: 1, sender: { op: 'contains', value: message().address } },
  });
  preferences.device.update({ showSmsNotificationDetails: true });
  await capture();
  await service.flush();
  const [record] = await transactionInboxRepository.findByDeviceSourceIds(A, ['one']);
  expect(record.processingStatus).toBe(InboxProcessingStatus.PENDING);
  expect(record.suggestedSourceAccountId).toBe(cashId);
  expect(deliver.mock.calls[0][1]).toContain('Cash');
  expect(deliver.mock.calls[0][1]).not.toContain('Food');
});

it('keeps the Device message reviewable elsewhere after explicit dismissal in one Workplace', async () => {
  await capture();
  const [record] = await transactionInboxRepository.findByDeviceSourceIds(A, ['one']);
  await smsService.markInboxRecordStatus(A, record.id, InboxProcessingStatus.DISMISSED);
  const [inA] = await transactionInboxRepository.findByDeviceSourceIds(A, ['one']);
  const [inB] = await transactionInboxRepository.findByDeviceSourceIds(B, ['one']);
  expect(inA.processingStatus).toBe(InboxProcessingStatus.DISMISSED);
  expect(inA.rawBody).toBe(message().body);
  expect(inB.processingStatus).toBe(InboxProcessingStatus.PENDING);
  expect(inB.rawBody).toBe(message().body);
});

it('requires manual review in B when the same Device message was already posted in A', async () => {
  const accountsA = await seedSmsTestAccounts(A);
  const accountsB = await seedSmsTestAccounts(B);
  await capture();
  const [record] = await transactionInboxRepository.findByDeviceSourceIds(A, ['one']);
  const journal = await seedExpenseJournal({
    ...accountsA,
    amount: 500,
    description: 'Lunch',
    journalDate: message().date,
  });
  await transactionInboxRepository.persistLink(
    A,
    record.id,
    journal.id,
    InboxProcessingStatus.IMPORTED,
  );
  await saveAccountMatcher(B, {
    accountId: accountsB.cashId as AccountId,
    definition: { version: 1, sender: { op: 'contains', value: message().address } },
  });
  preferences.workplace.update(B, {
    automaticTransactionCapture: {
      enabled: true,
      enabledAt: message().date - 1,
      uncategorizedAccountIds: { 'expense:INR': accountsB.expenseId as AccountId },
    },
  });
  expect(await smsSyncPipeline.scanMessages(B, [message()], undefined, { origin: 'arrival' })).toBe(
    0,
  );
  const [reviewB] = await transactionInboxRepository.findByDeviceSourceIds(B, ['one']);
  expect(reviewB.processingStatus).toBe(InboxProcessingStatus.PENDING);
  expect(reviewB.consumedWorkplaces?.map(workplace => workplace.workplaceId)).toEqual([A]);
});
