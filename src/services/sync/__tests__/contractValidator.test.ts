import {
  serializeSyncAccount,
  serializeSyncAccountMatcher,
  serializeSyncAccountMetadata,
  serializeSyncBudget,
  serializeSyncBudgetScope,
  serializeSyncPlannedPayment,
} from '../accountSyncPayload';
import {
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
} from '../contracts';
import {
  validatePartialSyncInboxRecord,
  validatePartialSyncJournal,
  validateSyncActionEnvelope,
  validateSyncActionPayload,
  validateSyncAuditEventPayload,
  validateSyncEntityType,
  validateSyncInboxRecordPayload,
  validateSyncJournalMetadataPayload,
  validateSyncPersonPayload,
  validateSyncPublishRequest,
  validateSyncPushRequest,
  validateSyncTransactionPayload,
  validateSyncWorkplaceSettingsPayload,
  validateSyncWorkplaceSnapshot,
} from '../contractValidator';
import {
  serializeSyncAuditEvent,
  serializeSyncInboxRecord,
  serializeSyncJournal,
  serializeSyncJournalMetadata,
  serializeSyncOpenItem,
  serializeSyncSettlementAllocation,
  serializeSyncTransaction,
} from '../journalSyncPayload';
import { formatSyncAggregateKey, parseSyncActionId } from '../outboxContracts';
import { serializeSyncPerson, serializeSyncPersonAccount } from '../personSyncPayload';
import { serializeSyncWorkplaceSettings } from '../workplaceSettingsSyncPayload';
import { serializeSyncWorkplace } from '../workplaceSyncPayload';
import {
  AccountSubtype,
  AccountType,
  AuditAction,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asBudgetId,
  asJournalId,
  asOpenItemId,
  asPersonAccountId,
  asPersonId,
  asPlannedPaymentId,
  asSettlementAllocationId,
  asTransactionId,
  asWorkplaceId,
} from '@/src/types/ids';

const NOW = 1796295600000;
const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const ACC_BANK = asAccountId('acc-hdfc');
const ACC_FOOD = asAccountId('acc-food');
const ACC_RECEIVABLE = asAccountId('acc-alice-receivable');
const BUDGET_ID = asBudgetId('bdg-1');
const PLAN_ID = asPlannedPaymentId('pp-1');
const JOURNAL_ID = asJournalId('jrn-1');
const TX_1 = asTransactionId('tx-1');
const TX_2 = asTransactionId('tx-2');
const PERSON_ID = asPersonId('per-1');
const PERSON_ACCOUNT_ID = asPersonAccountId('pa-1');
const OPEN_ITEM_ID = asOpenItemId('oi-1');
const ALLOC_ID = asSettlementAllocationId('sa-1');
const ACTION_ID = parseSyncActionId('018f7c20-0001-7000-8000-000000000001');
const DEVICE_ID = '22222222-2222-4222-8222-222222222222';

function buildValidSnapshot() {
  const workplace = serializeSyncWorkplace(
    {
      id: WP,
      name: 'Personal',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const workplaceSettings = serializeSyncWorkplaceSettings(WP, {
    autoSettlePeopleBalances: true,
    automaticTransactionCapture: {
      enabled: true,
      enabledAt: NOW - 500,
      uncategorizedAccountIds: { 'expense:INR': ACC_FOOD },
    },
    openCaptureMerchants: ['amazon'],
    captureDescriptionDefaults: { swiggy: 'Meals' },
    captureCategoryDefaults: [
      {
        merchant: 'swiggy',
        financialAccountId: ACC_BANK,
        kind: 'expense',
        currencyCode: 'INR',
        categoryAccountId: ACC_FOOD,
      },
    ],
    dismissedPatternIds: ['pat-1'],
    accountMatcherSuppressions: [
      {
        accountId: ACC_BANK,
        conditionsKey: 'sender:hdfcbk',
        reason: 'dismissed',
      },
    ],
    safeToSpendDays: 30,
  });

  const account = serializeSyncAccount(
    {
      id: ACC_BANK,
      workplaceId: WP,
      name: 'HDFC Checking',
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.BANK_CHECKING,
      currencyCode: 'INR',
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const accountMetadata = serializeSyncAccountMetadata(
    {
      id: 'am-1',
      workplaceId: WP,
      accountId: ACC_BANK,
      minimumBalanceAmount: 10000,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const accountMatcher = serializeSyncAccountMatcher(
    {
      id: 'matcher-1',
      workplaceId: WP,
      accountId: ACC_BANK,
      definitionJson: JSON.stringify({ version: 1, sender: 'HDFCBK' }),
      conditionsKey: 'sender:hdfcbk',
      isEnabled: true,
      provenance: 'user',
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const budget = serializeSyncBudget(
    {
      id: BUDGET_ID,
      workplaceId: WP,
      name: 'Monthly Food',
      amount: 15000,
      currencyCode: 'INR',
      startMonth: '2026-12',
      intervalType: 'MONTHLY',
      intervalN: 1,
      active: true,
      assetAccountIds: JSON.stringify([ACC_BANK]),
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const budgetScope = serializeSyncBudgetScope(
    {
      id: 'bs-1',
      workplaceId: WP,
      budgetId: BUDGET_ID,
      accountId: ACC_FOOD,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const plannedPayment = serializeSyncPlannedPayment(
    {
      id: PLAN_ID,
      workplaceId: WP,
      name: 'Rent',
      amount: 25000,
      currencyCode: 'INR',
      fromAccountId: ACC_BANK,
      toAccountId: ACC_FOOD,
      intervalN: 1,
      intervalType: PlannedPaymentInterval.MONTHLY,
      startDate: NOW,
      nextOccurrence: NOW,
      status: PlannedPaymentStatus.ACTIVE,
      isAutoPost: false,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const journal = serializeSyncJournal(
    {
      id: JOURNAL_ID,
      workplaceId: WP,
      journalDate: NOW,
      description: 'Coffee',
      currencyCode: 'INR',
      status: JournalStatus.POSTED,
      totalAmount: 250,
      transactionCount: 2,
      displayType: JournalDisplayType.EXPENSE,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const tx1 = serializeSyncTransaction(
    {
      id: TX_1,
      workplaceId: WP,
      journalId: JOURNAL_ID,
      accountId: ACC_FOOD,
      amount: 250,
      transactionType: TransactionType.DEBIT,
      currencyCode: 'INR',
      transactionDate: NOW,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const tx2 = serializeSyncTransaction(
    {
      id: TX_2,
      workplaceId: WP,
      journalId: JOURNAL_ID,
      accountId: ACC_BANK,
      amount: 250,
      transactionType: TransactionType.CREDIT,
      currencyCode: 'INR',
      transactionDate: NOW,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const journalMetadata = serializeSyncJournalMetadata(
    {
      id: 'jm-1',
      workplaceId: WP,
      journalId: JOURNAL_ID,
      importSource: 'sms',
      originalSmsId: 'sms-42',
      metadataJson: JSON.stringify({
        transactionCapture: {
          version: 1,
          merchant: 'Blue Tokai',
          sources: [{ channel: 'sms', sourceId: 'sms-42', fingerprint: 'legacy-fp' }],
        },
      }),
      referenceNumber: 'UTR123456',
      captureReviewState: 'confirmed',
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const person = serializeSyncPerson(
    {
      id: PERSON_ID,
      workplaceId: WP,
      name: 'Alice',
      email: 'alice@example.com',
      phone: '+919999999999',
      paymentHandle: 'alice@upi',
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const personAccount = serializeSyncPersonAccount(
    {
      id: PERSON_ACCOUNT_ID,
      workplaceId: WP,
      personId: PERSON_ID,
      accountId: ACC_RECEIVABLE,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const openItem = serializeSyncOpenItem(
    {
      id: OPEN_ITEM_ID,
      workplaceId: WP,
      personId: PERSON_ID,
      originatingJournalId: JOURNAL_ID,
      accountId: ACC_RECEIVABLE,
      direction: 'receivable',
      originalAmount: 250,
      currencyCode: 'INR',
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const settlementAllocation = serializeSyncSettlementAllocation(
    {
      id: ALLOC_ID,
      workplaceId: WP,
      personId: PERSON_ID,
      openItemId: OPEN_ITEM_ID,
      settlementJournalId: JOURNAL_ID,
      accountId: ACC_RECEIVABLE,
      allocationKind: 'repayment',
      amount: 250,
      isActive: true,
      createdAt: NOW - 1000,
      updatedAt: NOW,
    },
    NOW,
  );

  const smsInboxRecord = serializeSyncInboxRecord(
    {
      id: 'inb-1',
      workplaceId: WP,
      channel: 'sms',
      deviceSourceId: 'sms-42',
      inputDate: NOW,
      inputFingerprint: 'legacy-fp',
      parseStatus: InboxParseStatus.PARSED,
      parsedAmount: 250,
      parsedCurrencyCode: 'INR',
      parsedMerchant: 'Blue Tokai',
      direction: TransactionDirection.DEBIT,
      processingStatus: InboxProcessingStatus.IMPORTED,
      linkedJournalId: JOURNAL_ID,
      firstSeenAt: NOW - 500,
      lastScannedAt: NOW,
      createdAt: NOW - 500,
      updatedAt: NOW,
    },
    NOW,
  );

  const personAuditLog = serializeSyncAuditEvent(
    {
      id: 'aud-1',
      workplaceId: WP,
      entityType: 'person',
      entityId: PERSON_ID,
      action: AuditAction.CREATE,
      changes: JSON.stringify({
        schemaVersion: 2,
        action: 'CREATE',
        actor: { type: 'unknown' },
        after: { name: 'Alice', email: 'alice@example.com' },
      }),
      timestamp: NOW,
      createdAt: NOW,
      source: 'app',
      eventType: 'person.created',
    },
    NOW,
  );

  return {
    workplace,
    workplaceSettings,
    accounts: [account],
    accountMetadata: [accountMetadata],
    accountMatchers: [accountMatcher],
    budgets: [budget],
    budgetScopes: [budgetScope],
    plannedPayments: [plannedPayment],
    journals: [journal],
    transactions: [tx1, tx2],
    journalMetadata: [journalMetadata],
    people: [person],
    personAccounts: [personAccount],
    openItems: [openItem],
    settlementAllocations: [settlementAllocation],
    transactionInboxRecords: smsInboxRecord ? [smsInboxRecord] : [],
    auditLogs: [personAuditLog],
  };
}

describe('Phase 1 sync contract serializers and validator', () => {
  it('validates partial accepted records and rejects excluded fields', () => {
    expect(validatePartialSyncJournal({ id: 'journal-1', status: 'POSTED' })).toMatchObject({
      id: 'journal-1',
      status: 'POSTED',
    });
    const inbox = {
      id: 'inbox-1',
      workplaceId: 'workplace-1',
      channel: 'sms',
      processingStatus: 'imported',
      linkedJournalId: null,
      updatedAt: 10,
    };
    expect(validatePartialSyncInboxRecord(inbox)).toMatchObject({
      id: 'inbox-1',
      processingStatus: 'imported',
    });
    expect(() => validatePartialSyncJournal({ id: 'journal-1', unexpected: 1 })).toThrow();
    expect(() => validatePartialSyncInboxRecord({ ...inbox, channel: 'email' })).toThrow();
    expect(() => validatePartialSyncInboxRecord({ ...inbox, rawBody: 'private' })).toThrow();
  });

  it('accepts a complete allowlisted publish snapshot and preserves Person.email', () => {
    const snapshot = buildValidSnapshot();
    const request = {
      contractVersion: SYNC_CONTRACT_VERSION,
      clientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
      clientAppVersion: '1.14.0',
      idempotencyKey: 'pub-018f7c10-9a22-7000-8000-000000000001',
      originDeviceId: DEVICE_ID,
      clientPublishedAt: NOW,
      snapshot,
    };

    const validated = validateSyncPublishRequest(request);
    expect(validated.snapshot.people[0].email).toBe('alice@example.com');
    expect(JSON.parse(validated.snapshot.auditLogs[0].changes).after.email).toBe(
      'alice@example.com',
    );
  });

  it('accepts valid incremental push requests across entity action kinds', () => {
    const snapshot = buildValidSnapshot();
    const pushRequest = {
      contractVersion: SYNC_CONTRACT_VERSION,
      clientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
      originDeviceId: DEVICE_ID,
      actions: [
        {
          actionId: ACTION_ID,
          kind: 'person.upsert',
          clientEditedAt: NOW,
          baseRevisions: { [formatSyncAggregateKey('person', PERSON_ID)]: 1 },
          dependencies: [],
          payload: { person: snapshot.people[0] },
          auditEvents: snapshot.auditLogs,
        },
        {
          actionId: parseSyncActionId('018f7c20-0002-7000-8000-000000000002'),
          kind: 'journal.upsert',
          clientEditedAt: NOW,
          baseRevisions: { [formatSyncAggregateKey('journal', JOURNAL_ID)]: null },
          dependencies: [formatSyncAggregateKey('account', ACC_BANK)],
          payload: {
            journal: snapshot.journals[0],
            transactions: snapshot.transactions,
            journalMetadata: snapshot.journalMetadata[0],
            openItems: snapshot.openItems,
            settlementAllocations: snapshot.settlementAllocations,
            inboxRecords: snapshot.transactionInboxRecords,
          },
          auditEvents: [],
        },
        {
          actionId: parseSyncActionId('018f7c20-0003-7000-8000-000000000003'),
          kind: 'workplace_settings.update',
          clientEditedAt: NOW,
          baseRevisions: { [formatSyncAggregateKey('workplace_settings', WP)]: 1 },
          dependencies: [formatSyncAggregateKey('account', ACC_BANK)],
          payload: { workplaceSettings: snapshot.workplaceSettings },
          auditEvents: [],
        },
      ],
    };

    const validated = validateSyncPushRequest(pushRequest);
    expect(validated.actions).toHaveLength(3);
  });

  it('strips excluded fields at serialization boundaries', () => {
    const emailInbox = serializeSyncInboxRecord(
      {
        id: 'inb-email',
        workplaceId: WP,
        channel: 'email',
        deviceSourceId: 'gmail-1',
        inputDate: NOW,
        inputFingerprint: 'fp-email',
        parseStatus: InboxParseStatus.PARSED,
        direction: TransactionDirection.DEBIT,
        processingStatus: InboxProcessingStatus.PENDING,
        firstSeenAt: NOW,
        lastScannedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      },
      NOW,
    );
    expect(emailInbox).toBeNull();

    const metadata = serializeSyncJournalMetadata(
      {
        id: 'jm-email',
        workplaceId: WP,
        journalId: JOURNAL_ID,
        importSource: 'email',
        metadataJson: JSON.stringify({
          emailSubject: 'Your receipt',
          gmailMessageId: 'msg-1',
          rawSmsBody: 'Debited INR 250',
          transactionCapture: {
            version: 1,
            sources: [
              { channel: 'email', sourceId: 'gmail-1' },
              { channel: 'sms', sourceId: 'sms-1', fingerprint: 'raw-fp' },
            ],
          },
        }),
        createdAt: NOW,
        updatedAt: NOW,
      },
      NOW,
    );
    expect(metadata.importSource).toBeNull();
    expect(() => validateSyncJournalMetadataPayload(metadata)).not.toThrow();

    const settings = serializeSyncWorkplaceSettings(WP, {
      dismissedPatternIds: [],
      safeToSpendDays: 30,
      lastSelectedAccountId: ACC_BANK,
      historicalSmsCaptureBackfillVersion: 3,
      accountMatcherSuppressions: [
        {
          accountId: ACC_BANK,
          conditionsKey: 'sender:hdfcbk',
          reason: 'dismissed',
          rawBody: 'should-not-leak',
        } as never,
      ],
    } as never);
    expect('lastSelectedAccountId' in settings).toBe(false);
    expect('historicalSmsCaptureBackfillVersion' in settings).toBe(false);
    expect('rawBody' in settings.accountMatcherSuppressions[0]).toBe(false);
    expect(() => validateSyncWorkplaceSettingsPayload(settings)).not.toThrow();
  });

  it('rejects unsupported contract versions with SyncContractVersionUnsupportedError', () => {
    const snapshot = buildValidSnapshot();
    expect(() =>
      validateSyncPublishRequest({
        contractVersion: 'workplace-sync.v2',
        futureField: true,
        snapshot,
      }),
    ).toThrow(SyncContractVersionUnsupportedError);
    expect(() =>
      validateSyncPushRequest({
        contractVersion: 'workplace-sync.v0',
        actions: [],
      }),
    ).toThrow(SyncContractVersionUnsupportedError);
  });

  it.each([
    'deviceSmsInboxRecords',
    'balanceSnapshots',
    'balanceRebuildIntents',
    'currencies',
    'exchangeRates',
    'userPreferences',
    'devicePreferences',
    'gmailMessages',
  ])('rejects excluded entity collection "%s" in workplace snapshot', excludedKey => {
    const snapshot = buildValidSnapshot();
    expect(() => validateSyncWorkplaceSnapshot({ ...snapshot, [excludedKey]: [] })).toThrow(
      SyncContractValidationError,
    );
  });

  it('rejects unknown entity types', () => {
    expect(() => validateSyncEntityType('balance_snapshot')).toThrow(SyncContractValidationError);
    expect(() => validateSyncEntityType('device_sms_inbox_record')).toThrow(
      SyncContractValidationError,
    );
    expect(() => validateSyncEntityType('gmail_message')).toThrow(SyncContractValidationError);
  });

  it('rejects excluded derived, raw SMS, raw email, and WatermelonDB internal fields', () => {
    const snapshot = buildValidSnapshot();

    expect(() =>
      validateSyncTransactionPayload({ ...snapshot.transactions[0], runningBalance: 5000 }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncTransactionPayload({ ...snapshot.transactions[0], _status: 'synced' }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncJournalMetadataPayload({
        ...snapshot.journalMetadata[0],
        originalSmsSender: 'VK-HDFCBK',
      }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncJournalMetadataPayload({
        ...snapshot.journalMetadata[0],
        originalSmsBody: 'INR 250 debited',
      }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncJournalMetadataPayload({
        ...snapshot.journalMetadata[0],
        importSource: 'email',
      }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncJournalMetadataPayload({
        ...snapshot.journalMetadata[0],
        metadataJson: JSON.stringify({ emailSubject: 'Statement ready' }),
      }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncJournalMetadataPayload({
        ...snapshot.journalMetadata[0],
        metadataJson: JSON.stringify({
          transactionCapture: { sources: [{ channel: 'email', sourceId: 'gmail-1' }] },
        }),
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncInboxRecordPayload({ ...snapshot.transactionInboxRecords[0], channel: 'email' }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncInboxRecordPayload({
        ...snapshot.transactionInboxRecords[0],
        rawBody: 'raw sms text',
      }),
    ).toThrow(SyncContractValidationError);
    expect(() =>
      validateSyncInboxRecordPayload({
        ...snapshot.transactionInboxRecords[0],
        senderAddress: 'bank@example.com',
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncWorkplaceSettingsPayload({
        ...snapshot.workplaceSettings,
        lastSelectedAccountId: ACC_BANK,
      }),
    ).toThrow(SyncContractValidationError);

    expect(() => validateSyncPersonPayload({ ...snapshot.people[0], _changed: 'email' })).toThrow(
      SyncContractValidationError,
    );
  });

  it('rejects excluded email and raw SMS audit events while allowing Person.email audits', () => {
    const snapshot = buildValidSnapshot();
    expect(() => validateSyncAuditEventPayload(snapshot.auditLogs[0])).not.toThrow();

    expect(() =>
      validateSyncAuditEventPayload({
        ...snapshot.auditLogs[0],
        entityType: 'transaction_inbox_record',
        changes: JSON.stringify({ after: { channel: 'email' } }),
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncAuditEventPayload({
        ...snapshot.auditLogs[0],
        changes: JSON.stringify({ after: { rawSmsBody: 'secret sms' } }),
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncAuditEventPayload({
        ...snapshot.auditLogs[0],
        entityType: 'balance_snapshot',
      }),
    ).toThrow(SyncContractValidationError);
  });

  it('rejects malformed action envelopes and payloads', () => {
    const snapshot = buildValidSnapshot();

    expect(() =>
      validateSyncActionEnvelope({
        actionId: ACTION_ID,
        kind: 'unknown.action',
        clientEditedAt: NOW,
        baseRevisions: {},
        dependencies: [],
        payload: {},
        auditEvents: [],
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncActionPayload('journal.upsert', {
        journal: { ...snapshot.journals[0], status: JournalStatus.DRAFT },
        transactions: snapshot.transactions,
        journalMetadata: null,
        openItems: [],
        settlementAllocations: [],
        inboxRecords: [],
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncActionPayload('person.upsert', {
        person: snapshot.people[0],
        extraField: 'nope',
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncActionPayload('account_matcher.delete', {
        tombstone: {
          entityType: 'account_matcher',
          entityId: 'matcher-1',
          workplaceId: WP,
          deletedAt: NOW,
          rawBody: 'leak',
        },
      }),
    ).toThrow(SyncContractValidationError);

    expect(() =>
      validateSyncPushRequest({
        contractVersion: SYNC_CONTRACT_VERSION,
        clientSchemaVersion: SYNC_CLIENT_SCHEMA_VERSION,
        originDeviceId: DEVICE_ID,
        actions: [],
      }),
    ).toThrow(SyncContractValidationError);
  });
});
