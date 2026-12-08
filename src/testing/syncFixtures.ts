import { database } from '@/src/data/database/Database';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import {
  readOutboxAction,
  syncOutboxRepository,
  type EnqueueSyncOutboxActionInput,
} from '@/src/data/repositories/SyncOutboxRepository';
import { recordWrite } from '@/src/data/repositories/syncAggregateRecords';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncRecordWrite } from '@/src/domain/sync/actions';
import {
  formatRecordKey,
  type SyncAuditEventPayload,
  type SyncRecordKey,
} from '@/src/domain/sync/keys';
import {
  decodeSyncRecord,
  encodeSyncRecordPayload,
  type SyncRecord,
} from '@/src/domain/sync/recordCodec';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import type { SyncConflictRecord } from '@/src/data/repositories/SyncConflictRepository';
import type { SyncWorkplaceSnapshot } from '@/src/domain/sync/workplaceSnapshotIntegrity';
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
  type WorkplaceId,
} from '@/src/types/ids';
import {
  AccountSubtype,
  AccountType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';

export function syncRecordKey(entityType: Parameters<typeof formatRecordKey>[0], entityId: string) {
  return formatRecordKey(entityType, entityId);
}

export function accountWrite(
  account: {
    id: string;
    workplaceId: WorkplaceId;
    name: string;
    accountType: string;
    accountSubtype?: string | null;
    currencyCode: string;
    parentAccountId?: string | null;
    description?: string | null;
    icon?: string | null;
    color?: string | null;
    orderNum?: number | null;
    reconciledAt?: number | null;
    archivedAt?: number | null;
    createdAt: number;
    updatedAt: number;
    deletedAt?: number | null;
  },
  baseRevision: number | null = null,
): SyncRecordWrite {
  return recordWrite(
    formatRecordKey('account', account.id),
    false,
    encodeSyncRecordPayload('account', {
      ...account,
      accountSubtype: account.accountSubtype ?? null,
      parentAccountId: account.parentAccountId ?? null,
      description: account.description ?? null,
      icon: account.icon ?? null,
      color: account.color ?? null,
      orderNum: account.orderNum ?? null,
      reconciledAt: account.reconciledAt ?? null,
      archivedAt: account.archivedAt ?? null,
      deletedAt: account.deletedAt ?? null,
      metadata: null,
    }),
    baseRevision,
  );
}

export function workplaceWrite(
  workplaceId: WorkplaceId,
  name = 'Books',
  baseRevision: number | null = null,
): SyncRecordWrite {
  return recordWrite(
    formatRecordKey('workplace', workplaceId),
    false,
    encodeSyncRecordPayload('workplace', {
      id: workplaceId,
      name,
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt: 100,
      updatedAt: 100,
    }),
    baseRevision,
  );
}

export function workplaceSettingsPayload(workplaceId = asWorkplaceId('workplace-1')) {
  return encodeSyncRecordPayload('workplace_settings', {
    workplaceId,
    autoSettlePeopleBalances: true,
    automaticTransactionCapture: {
      enabled: true,
      enabledAt: 100,
      uncategorizedAccountIds: { INR: asAccountId('acc-expense') },
    },
    openCaptureMerchants: ['Coffee Shop'],
    captureDescriptionDefaults: { 'coffee-shop': 'Morning Coffee' },
    captureCategoryDefaults: [],
    dismissedPatternIds: ['pat-1'],
    accountMatcherSuppressions: [
      { accountId: asAccountId('acc-bank'), conditionsKey: 'sender:hdfc', reason: 'dismissed' },
    ],
    safeToSpendDays: 14,
  });
}

export function accountMatcherPayload(
  id = 'matcher-1',
  workplaceId = asWorkplaceId('workplace-1'),
  accountId = 'acc-bank',
) {
  return encodeSyncRecordPayload('account_matcher', {
    id,
    workplaceId,
    accountId: asAccountId(accountId),
    definitionJson: JSON.stringify({ sender: 'HDFCBK', accountMask: '1234' }),
    conditionsKey: 'sender:hdfcbk|mask:1234',
    isEnabled: true,
    provenance: 'user',
    createdAt: 100,
    updatedAt: 100,
  });
}

export function budgetPayload(
  id = 'budget-1',
  workplaceId = asWorkplaceId('workplace-1'),
  scopeAccountIds: string[] = ['acc-expense'],
  assetAccountIds: string[] = ['acc-bank'],
) {
  return encodeSyncRecordPayload('budget', {
    id: asBudgetId(id),
    workplaceId,
    name: 'Monthly Living',
    amount: 25000,
    currencyCode: 'INR',
    startMonth: '2026-12',
    intervalType: 'MONTHLY',
    intervalN: 1,
    startDate: 100,
    recurrenceDay: 1,
    recurrenceMonth: null,
    active: true,
    assetAccountIds: assetAccountIds.map(asAccountId),
    scopes: scopeAccountIds.map((accountId, index) => ({
      id: `scope-${index + 1}`,
      accountId: asAccountId(accountId),
      createdAt: 100,
      updatedAt: 100,
    })),
    createdAt: 100,
    updatedAt: 100,
  });
}

export function plannedPaymentPayload(
  id = 'plan-1',
  workplaceId = asWorkplaceId('workplace-1'),
  fromAccountId = 'acc-bank',
  toAccountId: string | null = 'acc-expense',
) {
  return encodeSyncRecordPayload('planned_payment', {
    id: asPlannedPaymentId(id),
    workplaceId,
    name: 'Rent',
    description: 'Monthly apartment rent',
    amount: 15000,
    currencyCode: 'INR',
    fxMode: 'fixed',
    destinationAmount: 15000,
    fromAccountId: asAccountId(fromAccountId),
    toAccountId: toAccountId ? asAccountId(toAccountId) : null,
    intervalN: 1,
    intervalType: PlannedPaymentInterval.MONTHLY,
    startDate: 100,
    endDate: null,
    nextOccurrence: 200,
    status: PlannedPaymentStatus.ACTIVE,
    isAutoPost: true,
    recurrenceDay: 5,
    recurrenceMonth: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  });
}

export function journalPayload(
  description = 'Coffee',
  id = 'journal-1',
  workplaceId = asWorkplaceId('workplace-1'),
) {
  return encodeSyncRecordPayload('journal', {
    id: asJournalId(id),
    workplaceId,
    description,
    notes: null,
    journalDate: 100,
    currencyCode: 'INR',
    status: JournalStatus.POSTED,
    totalAmount: 0,
    transactionCount: 0,
    displayType: JournalDisplayType.EXPENSE,
    originalJournalId: null,
    reversingJournalId: null,
    plannedPaymentId: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    transactions: [],
    metadata: null,
  });
}

export function personPayload(id = 'person-1', workplaceId = asWorkplaceId('workplace-1')) {
  return encodeSyncRecordPayload('person', {
    id: asPersonId(id),
    workplaceId,
    name: 'Alex Rivera',
    notes: 'Shared dinner split',
    icon: 'user',
    color: '#2B6CB0',
    defaultCurrencyCode: 'INR',
    paymentHandle: 'alex@upi',
    phone: '+919999999999',
    email: 'alex@example.com',
    isPinned: true,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  });
}

export function personAccountPayload(
  id = 'person-account-1',
  workplaceId = asWorkplaceId('workplace-1'),
  personId = 'person-1',
  accountId = 'acc-receivable',
) {
  return encodeSyncRecordPayload('person_account', {
    id: asPersonAccountId(id),
    workplaceId,
    personId: asPersonId(personId),
    accountId: asAccountId(accountId),
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  });
}

export function openItemPayload(
  id = 'open-item-1',
  workplaceId = asWorkplaceId('workplace-1'),
  personId = 'person-1',
  originatingJournalId = 'journal-posted',
  accountId = 'acc-receivable',
) {
  return encodeSyncRecordPayload('open_item', {
    id: asOpenItemId(id),
    workplaceId,
    personId: asPersonId(personId),
    originatingJournalId: asJournalId(originatingJournalId),
    accountId: asAccountId(accountId),
    direction: 'receivable',
    originalAmount: 500,
    currencyCode: 'INR',
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  });
}

export function settlementAllocationPayload(
  id = 'settlement-1',
  workplaceId = asWorkplaceId('workplace-1'),
  personId = 'person-1',
  openItemId = 'open-item-1',
  settlementJournalId = 'journal-settlement',
  accountId = 'acc-receivable',
) {
  return encodeSyncRecordPayload('settlement_allocation', {
    id: asSettlementAllocationId(id),
    workplaceId,
    personId: asPersonId(personId),
    openItemId: asOpenItemId(openItemId),
    settlementJournalId: asJournalId(settlementJournalId),
    accountId: asAccountId(accountId),
    allocationKind: 'repayment',
    amount: 250,
    isActive: true,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
  });
}

export function inboxRecordPayload(
  id = 'inbox-1',
  workplaceId = asWorkplaceId('workplace-1'),
  linkedJournalId: string | null = 'journal-posted',
  channel: 'sms' | 'voice' = 'sms',
) {
  return encodeSyncRecordPayload('inbox_record', {
    id,
    workplaceId,
    channel,
    deviceSourceId: 'device-source-1',
    inputDate: 100,
    inputFingerprint: 'sha256:abcdef0123456789',
    parseStatus: InboxParseStatus.PARSED,
    parsedAmount: 500,
    parsedCurrencyCode: 'INR',
    parsedMerchant: 'Coffee Shop',
    parsedAccountSource: 'HDFC 1234',
    referenceNumber: 'UTR-12345',
    direction: TransactionDirection.DEBIT,
    processingStatus: InboxProcessingStatus.IMPORTED,
    linkedJournalId: linkedJournalId ? asJournalId(linkedJournalId) : null,
    duplicateJournalId: null,
    duplicateConfidence: null,
    parseConfidence: 0.96,
    parseReason: 'matched_template',
    metadataJson: JSON.stringify({ merchantCategory: 'food' }),
    firstSeenAt: 90,
    lastScannedAt: 95,
    processedAt: 100,
    createdAt: 90,
    updatedAt: 100,
  });
}

export function goldenWorkplaceSnapshotFixture(
  workplaceId: WorkplaceId = asWorkplaceId('44444444-4444-4444-8444-444444444444'),
): SyncWorkplaceSnapshot {
  const wrap = (recordKey: string, payload: unknown): SyncRecord =>
    decodeSyncRecord({
      recordKey,
      revision: 1,
      serverSeq: 1,
      deleted: false,
      payload,
    });

  const bankAccount = encodeSyncRecordPayload('account', {
    id: asAccountId('acc-bank'),
    workplaceId,
    name: 'Main Bank',
    accountType: AccountType.ASSET,
    accountSubtype: AccountSubtype.BANK_CHECKING,
    currencyCode: 'INR',
    parentAccountId: null,
    description: 'Primary checking',
    icon: 'landmark',
    color: '#1A365D',
    orderNum: 1,
    reconciledAt: null,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    metadata: null,
  });

  const cardAccount = encodeSyncRecordPayload('account', {
    id: asAccountId('acc-card'),
    workplaceId,
    name: 'Travel Card',
    accountType: AccountType.LIABILITY,
    accountSubtype: AccountSubtype.CREDIT_CARD,
    currencyCode: 'INR',
    parentAccountId: null,
    description: null,
    icon: 'credit-card',
    color: '#9B2C2C',
    orderNum: 2,
    reconciledAt: null,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    metadata: {
      id: 'acc-meta-card',
      statementDay: 15,
      dueDay: 5,
      minimumPaymentAmount: 500,
      minimumBalanceAmount: null,
      creditLimitAmount: 100000,
      aprBps: 3600,
      emiDay: null,
      loanTenureMonths: null,
      autopayEnabled: true,
      gracePeriodDays: 20,
      payFromAccountId: asAccountId('acc-bank'),
      minPaymentOnly: false,
      minimumPaymentPercent: 5,
      notes: 'Autopay from Main Bank',
      createdAt: 100,
      updatedAt: 100,
    },
  });

  const expenseAccount = encodeSyncRecordPayload('account', {
    id: asAccountId('acc-expense'),
    workplaceId,
    name: 'Food & Dining',
    accountType: AccountType.EXPENSE,
    accountSubtype: AccountSubtype.FOOD,
    currencyCode: 'INR',
    parentAccountId: null,
    description: null,
    icon: 'utensils',
    color: '#C05621',
    orderNum: 3,
    reconciledAt: null,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    metadata: null,
  });

  const childExpenseAccount = encodeSyncRecordPayload('account', {
    id: asAccountId('acc-coffee'),
    workplaceId,
    name: 'Coffee',
    accountType: AccountType.EXPENSE,
    accountSubtype: AccountSubtype.FOOD,
    currencyCode: 'INR',
    parentAccountId: asAccountId('acc-expense'),
    description: null,
    icon: 'coffee',
    color: '#C05621',
    orderNum: 4,
    reconciledAt: null,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    metadata: null,
  });

  const receivableAccount = encodeSyncRecordPayload('account', {
    id: asAccountId('acc-receivable'),
    workplaceId,
    name: 'Alex Receivable',
    accountType: AccountType.ASSET,
    accountSubtype: AccountSubtype.RECEIVABLE,
    currencyCode: 'INR',
    parentAccountId: null,
    description: null,
    icon: 'user',
    color: '#2B6CB0',
    orderNum: 5,
    reconciledAt: null,
    archivedAt: null,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    metadata: null,
  });

  const postedJournal = encodeSyncRecordPayload('journal', {
    id: asJournalId('journal-posted'),
    workplaceId,
    journalDate: 100,
    description: 'Shared Dinner',
    notes: 'Split with Alex',
    currencyCode: 'INR',
    status: JournalStatus.POSTED,
    originalJournalId: null,
    reversingJournalId: null,
    plannedPaymentId: asPlannedPaymentId('plan-1'),
    totalAmount: 500,
    transactionCount: 2,
    displayType: JournalDisplayType.EXPENSE,
    createdAt: 100,
    updatedAt: 100,
    deletedAt: null,
    transactions: [
      {
        id: asTransactionId('tx-1'),
        accountId: asAccountId('acc-receivable'),
        amount: 500,
        transactionType: TransactionType.DEBIT,
        currencyCode: 'INR',
        transactionDate: 100,
        notes: 'Alex owes half',
        exchangeRate: null,
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
      {
        id: asTransactionId('tx-2'),
        accountId: asAccountId('acc-bank'),
        amount: 500,
        transactionType: TransactionType.CREDIT,
        currencyCode: 'INR',
        transactionDate: 100,
        notes: 'Paid from bank',
        exchangeRate: null,
        createdAt: 100,
        updatedAt: 100,
        deletedAt: null,
      },
    ],
    metadata: {
      id: 'jmeta-1',
      importSource: 'sms',
      originalSmsId: 'sms-1',
      metadataJson: JSON.stringify({ merchant: 'Bistro' }),
      referenceNumber: 'UTR-12345',
      captureReviewState: 'reviewed',
      hasHistoricalSmsEvidence: true,
      createdAt: 100,
      updatedAt: 100,
    },
  });

  const settlementJournal = encodeSyncRecordPayload('journal', {
    id: asJournalId('journal-settlement'),
    workplaceId,
    journalDate: 120,
    description: 'Alex Repayment',
    notes: null,
    currencyCode: 'INR',
    status: JournalStatus.POSTED,
    originalJournalId: null,
    reversingJournalId: null,
    plannedPaymentId: null,
    totalAmount: 250,
    transactionCount: 2,
    displayType: JournalDisplayType.TRANSFER,
    createdAt: 120,
    updatedAt: 120,
    deletedAt: null,
    transactions: [
      {
        id: asTransactionId('tx-3'),
        accountId: asAccountId('acc-bank'),
        amount: 250,
        transactionType: TransactionType.DEBIT,
        currencyCode: 'INR',
        transactionDate: 120,
        notes: null,
        exchangeRate: null,
        createdAt: 120,
        updatedAt: 120,
        deletedAt: null,
      },
      {
        id: asTransactionId('tx-4'),
        accountId: asAccountId('acc-receivable'),
        amount: 250,
        transactionType: TransactionType.CREDIT,
        currencyCode: 'INR',
        transactionDate: 120,
        notes: null,
        exchangeRate: null,
        createdAt: 120,
        updatedAt: 120,
        deletedAt: null,
      },
    ],
    metadata: null,
  });

  const records: SyncRecord[] = [
    wrap(
      `workplace:${workplaceId}`,
      encodeSyncRecordPayload('workplace', {
        id: workplaceId,
        name: 'Golden Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        createdAt: 100,
        updatedAt: 100,
      }),
    ),
    wrap(`workplace_settings:${workplaceId}`, workplaceSettingsPayload(workplaceId)),
    wrap('account:acc-bank', bankAccount),
    wrap('account:acc-card', cardAccount),
    wrap('account:acc-expense', expenseAccount),
    wrap('account:acc-coffee', childExpenseAccount),
    wrap('account:acc-receivable', receivableAccount),
    wrap('account_matcher:matcher-1', accountMatcherPayload('matcher-1', workplaceId, 'acc-bank')),
    wrap(
      'budget:budget-1',
      budgetPayload('budget-1', workplaceId, ['acc-expense', 'acc-coffee'], ['acc-bank']),
    ),
    wrap(
      'planned_payment:plan-1',
      plannedPaymentPayload('plan-1', workplaceId, 'acc-bank', 'acc-expense'),
    ),
    wrap('journal:journal-posted', postedJournal),
    wrap('journal:journal-settlement', settlementJournal),
    wrap('person:person-1', personPayload('person-1', workplaceId)),
    wrap(
      'person_account:person-account-1',
      personAccountPayload('person-account-1', workplaceId, 'person-1', 'acc-receivable'),
    ),
    wrap(
      'open_item:open-item-1',
      openItemPayload('open-item-1', workplaceId, 'person-1', 'journal-posted', 'acc-receivable'),
    ),
    wrap(
      'settlement_allocation:settlement-1',
      settlementAllocationPayload(
        'settlement-1',
        workplaceId,
        'person-1',
        'open-item-1',
        'journal-settlement',
        'acc-receivable',
      ),
    ),
    wrap(
      'inbox_record:inbox-1',
      inboxRecordPayload('inbox-1', workplaceId, 'journal-posted', 'sms'),
    ),
    wrap('inbox_record:inbox-2', inboxRecordPayload('inbox-2', workplaceId, null, 'voice')),
  ];

  const auditEvents: SyncAuditEventPayload[] = [
    {
      id: 'audit-known-1',
      actingUserId: '11111111-1111-4111-8111-111111111111' as SyncAuditEventPayload['actingUserId'],
      originDeviceId:
        '22222222-2222-4222-8222-222222222222' as SyncAuditEventPayload['originDeviceId'],
      payload: {
        entityType: 'journal',
        entityId: 'journal-posted',
        action: 'CREATE',
        changes: JSON.stringify({ after: { description: 'Shared Dinner' } }),
        timestamp: 100,
        createdAt: 100,
        source: 'manual',
        eventType: 'journal.created',
        correlationId: null,
      },
    },
    {
      id: 'audit-unknown-2',
      actingUserId: null,
      originDeviceId: null,
      payload: {
        entityType: 'workplace',
        entityId: workplaceId,
        action: 'UPDATE',
        changes: JSON.stringify({ after: { name: 'Golden Books' } }),
        timestamp: 101,
        createdAt: 101,
        source: null,
        eventType: 'workplace.updated',
        correlationId: null,
      },
    },
  ];

  return { records, auditEvents };
}

export async function linkWorkplaceToCloud(
  workplaceId: WorkplaceId,
  cloudWorkplaceId: string = workplaceId,
): Promise<void> {
  await workplaceSyncStateRepository.upsertState(workplaceId, {
    cloudWorkplaceId,
    syncMode: 'automatic',
  });
}

export async function enqueueSyncWrite(
  input: EnqueueSyncOutboxActionInput,
): Promise<SyncOutboxActionRecord> {
  return database.write(async () => {
    const context = await syncOutboxRepository.preloadEnqueueContext([
      { workplaceId: input.workplaceId, recordKeys: input.writes.map(write => write.recordKey) },
    ]);
    const prepared = syncOutboxRepository.prepareEnqueueBatchSync([input], context);
    const models = prepared.operations();
    await database.batch(models);
    const action = models[0];
    if (!(action instanceof SyncOutboxAction)) throw new Error('Missing queued sync write');
    return readOutboxAction(action);
  });
}

export async function findSyncAction(workplaceId: WorkplaceId, actionId: string) {
  const actions = await syncOutboxRepository.listActions(workplaceId);
  return actions.find(action => action.actionId === actionId) ?? null;
}

export function writeFor(action: SyncOutboxActionRecord, recordKey: SyncRecordKey) {
  return action.writes.find(write => write.recordKey === recordKey);
}

export function conflictFixture(overrides: Partial<SyncConflictRecord> = {}): SyncConflictRecord {
  const workplaceId = overrides.workplaceId ?? asWorkplaceId('workplace-1');
  const recordKey = overrides.recordKey ?? formatRecordKey('journal', 'journal-1');
  const proposed = journalPayload(
    'Local coffee',
    recordKey.slice(recordKey.indexOf(':') + 1),
    workplaceId,
  );
  return {
    workplaceId,
    actionId: '018f7c20-0001-7000-8000-000000000001',
    recordKey,
    entityType: 'journal',
    entityId: 'journal-1',
    conflictId: 'conflict-1',
    status: 'open',
    conflictReason: 'revision_mismatch',
    acceptedRevision: 2,
    acceptedSeq: 2,
    acceptedDeleted: false,
    acceptedPayloadJson: JSON.stringify(journalPayload('Cloud coffee', 'journal-1', workplaceId)),
    proposedBaseRevision: 1,
    proposed: { deleted: false, payload: proposed },
    createdAt: 100,
    updatedAt: 100,
    replacementActionId: null,
    replacementAcceptedSeq: null,
    ...overrides,
  };
}
