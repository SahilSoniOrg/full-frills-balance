import type {
  InvalidatedDependentAction,
  SyncConflictRecord,
} from '@/src/services/sync/WorkplaceConflictResolutionService';
import {
  presentInvalidatedDependentAction,
  presentSyncConflict,
  presentSyncConflicts,
} from '@/src/features/settings/utils/syncConflictPresentation';
import {
  formatSyncAggregateKey,
  parseSyncActionId,
  type SyncActionKind,
  type SyncEntityType,
} from '@/src/services/sync/outboxContracts';
import { asWorkplaceId } from '@/src/types/ids';

const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');
const ACT_1 = parseSyncActionId('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

function makeConflict(overrides: Partial<SyncConflictRecord> = {}): SyncConflictRecord {
  const entityType: SyncEntityType = overrides.entityType ?? 'journal';
  const entityId = overrides.entityId ?? 'jrn-1';
  return {
    workplaceId: WP,
    conflictId: 'cnf-1',
    actionId: ACT_1,
    aggregateKey: formatSyncAggregateKey(entityType, entityId),
    entityType,
    entityId,
    status: 'open',
    conflictReason: 'revision_mismatch',
    acceptedRevision: 3,
    acceptedSeq: 41,
    acceptedAt: Date.UTC(2026, 11, 4, 10, 0, 0),
    acceptedByDeviceId: 'dev-cloud',
    acceptedState: {},
    proposedBaseRevision: 2,
    proposedActionKind: 'journal.upsert',
    proposedAction: { kind: 'journal.upsert', payload: {} },
    createdAt: Date.UTC(2026, 11, 4, 10, 0, 0),
    updatedAt: Date.UTC(2026, 11, 4, 10, 0, 0),
    ...overrides,
  };
}

describe('syncConflictPresentation', () => {
  it('excludes audit logs from conflict presentation', () => {
    const auditByType = makeConflict({
      conflictId: 'cnf-audit-1',
      entityType: 'audit',
      entityId: 'aud-1',
      proposedActionKind: 'audit.append',
    });
    const auditByKind = makeConflict({
      conflictId: 'cnf-audit-2',
      entityType: 'journal',
      entityId: 'jrn-1',
      proposedActionKind: 'audit.append',
    });
    const valid = makeConflict({
      conflictId: 'cnf-valid',
      entityType: 'account',
      entityId: 'acc-1',
      proposedActionKind: 'account.upsert',
      acceptedState: { account: { id: 'acc-1', name: 'Checking', currencyCode: 'INR' } },
      proposedAction: {
        kind: 'account.upsert',
        payload: { account: { id: 'acc-1', name: 'Main Checking', currencyCode: 'INR' } },
      },
    });

    expect(presentSyncConflict(auditByType)).toBeNull();
    expect(presentSyncConflict(auditByKind)).toBeNull();

    const list = presentSyncConflicts([auditByType, valid, auditByKind]);
    expect(list.map(item => item.conflictId)).toEqual(['cnf-valid']);
  });

  it('produces readable comparisons and never dumps raw payload JSON', () => {
    const conflict = makeConflict({
      entityType: 'journal',
      entityId: 'jrn-coffee',
      acceptedState: {
        journal: {
          id: 'jrn-coffee',
          description: 'Coffee',
          totalAmount: 250,
          currencyCode: 'INR',
          journalDate: Date.UTC(2026, 11, 1),
          status: 'POSTED',
          transactionCount: 2,
          notes: 'Cloud note',
        },
        journalMetadata: {
          metadataJson: '{"secretRawKey":"SHOULD_NEVER_RENDER"}',
        },
      },
      proposedAction: {
        kind: 'journal.upsert',
        payload: {
          journal: {
            id: 'jrn-coffee',
            description: 'Blue Tokai Coffee',
            totalAmount: 300,
            currencyCode: 'INR',
            journalDate: Date.UTC(2026, 11, 1),
            status: 'POSTED',
            transactionCount: 2,
            notes: 'Oat latte',
          },
          journalMetadata: {
            metadataJson: '{"proposedSecret":"MUST_NOT_LEAK"}',
          },
        },
      },
    });

    const presented = presentSyncConflict(conflict);
    expect(presented).not.toBeNull();
    expect(presented?.entityLabel).toBe('Transaction');
    expect(presented?.recordTitle).toBe('Blue Tokai Coffee');
    expect(presented?.isCloudDeleted).toBe(false);

    const amountRow = presented?.comparisons.find(c => c.key === 'totalAmount');
    expect(amountRow).toEqual({
      key: 'totalAmount',
      label: 'Total Amount',
      cloudValue: '250',
      localValue: '300',
      changed: true,
    });

    const serialized = JSON.stringify(presented);
    expect(serialized).not.toContain('SHOULD_NEVER_RENDER');
    expect(serialized).not.toContain('MUST_NOT_LEAK');
    expect(serialized).not.toContain('metadataJson');
  });

  it('clearly labels records deleted in the cloud', () => {
    const conflict = makeConflict({
      entityType: 'journal',
      entityId: 'jrn-del',
      conflictReason: 'accepted_deletion',
      acceptedState: {
        deleted: true,
        journal: {
          id: 'jrn-del',
          deletedAt: Date.UTC(2026, 11, 3),
        },
      },
      proposedAction: {
        kind: 'journal.upsert',
        payload: {
          journal: {
            id: 'jrn-del',
            description: 'Dinner',
            totalAmount: 950,
            currencyCode: 'INR',
            status: 'POSTED',
          },
        },
      },
    });

    const presented = presentSyncConflict(conflict);
    expect(presented?.isCloudDeleted).toBe(true);
    expect(presented?.supportsDeletionReinstatement).toBe(true);
    expect(presented?.reasonBadge).toBe('Deleted in cloud');
    const stateRow = presented?.comparisons.find(c => c.key === 'recordState');
    expect(stateRow?.cloudValue).toContain('Deleted in cloud');
    expect(stateRow?.localValue).toBe('Keep / reinstate transaction');
  });

  it.each<[SyncEntityType, SyncActionKind, Record<string, unknown>, Record<string, unknown>]>([
    [
      'workplace',
      'workplace.update',
      { workplace: { id: WP, name: 'Personal', defaultCurrencyCode: 'INR', icon: 'briefcase' } },
      { workplace: { id: WP, name: 'Home', defaultCurrencyCode: 'USD', icon: 'home' } },
    ],
    [
      'workplace_settings',
      'workplace_settings.update',
      { workplaceSettings: { safeToSpendDays: 30, autoSettlePeopleBalances: false } },
      { workplaceSettings: { safeToSpendDays: 60, autoSettlePeopleBalances: true } },
    ],
    [
      'account',
      'account.upsert',
      { account: { id: 'acc-1', name: 'HDFC', accountType: 'ASSET', currencyCode: 'INR' } },
      { account: { id: 'acc-1', name: 'HDFC Savings', accountType: 'ASSET', currencyCode: 'INR' } },
    ],
    [
      'account_matcher',
      'account_matcher.upsert',
      {
        accountMatcher: {
          id: 'am-1',
          isEnabled: true,
          provenance: 'user',
          definitionJson: '{"version":1,"flow":"debit","sender":{"pattern":"HDFCBK"}}',
        },
      },
      {
        accountMatcher: {
          id: 'am-1',
          isEnabled: false,
          provenance: 'user',
          definitionJson: '{"version":1,"flow":"credit","body":{"pattern":"SALARY"}}',
        },
      },
    ],
    [
      'budget',
      'budget.upsert',
      {
        budget: {
          id: 'bdg-1',
          name: 'Dining',
          amount: 5000,
          currencyCode: 'INR',
          intervalN: 1,
          intervalType: 'MONTH',
        },
      },
      {
        budget: {
          id: 'bdg-1',
          name: 'Dining',
          amount: 6500,
          currencyCode: 'INR',
          intervalN: 1,
          intervalType: 'MONTH',
        },
      },
    ],
    [
      'planned_payment',
      'planned_payment.upsert',
      {
        plannedPayment: {
          id: 'pp-1',
          name: 'Rent',
          amount: 25000,
          currencyCode: 'INR',
          status: 'ACTIVE',
        },
      },
      {
        plannedPayment: {
          id: 'pp-1',
          name: 'Rent',
          amount: 27000,
          currencyCode: 'INR',
          status: 'ACTIVE',
        },
      },
    ],
    [
      'person',
      'person.upsert',
      { person: { id: 'per-1', name: 'Alex', email: 'alex@old.test' } },
      { person: { id: 'per-1', name: 'Alex', email: 'alex@new.test' } },
    ],
    [
      'person_account',
      'person_account.link',
      { personAccount: { id: 'pa-1', personId: 'per-1', accountId: 'acc-1' } },
      { personAccount: { id: 'pa-1', personId: 'per-2', accountId: 'acc-1' } },
    ],
    [
      'inbox_record',
      'inbox_record.upsert',
      {
        inboxRecord: {
          id: 'inb-1',
          channel: 'sms',
          parsedMerchant: 'Swiggy',
          parsedAmount: 420,
          parsedCurrencyCode: 'INR',
          processingStatus: 'pending',
          rawBody: 'RAW_SMS_MUST_NOT_APPEAR',
        },
      },
      {
        inboxRecord: {
          id: 'inb-1',
          channel: 'sms',
          parsedMerchant: 'Swiggy',
          parsedAmount: 420,
          parsedCurrencyCode: 'INR',
          processingStatus: 'dismissed',
        },
      },
    ],
  ])(
    'presents %s conflicts through the allowlist without raw JSON',
    (entityType, kind, acceptedState, payload) => {
      const presented = presentSyncConflict(
        makeConflict({
          entityType,
          entityId: 'rec-1',
          proposedActionKind: kind,
          acceptedState,
          proposedAction: { kind, payload },
        }),
      );
      expect(presented).not.toBeNull();
      expect(presented!.comparisons.length).toBeGreaterThan(0);
      const allValues = presented!.comparisons.flatMap(c => [c.cloudValue, c.localValue]).join(' ');
      expect(allValues).not.toContain('{');
      expect(allValues).not.toContain('RAW_SMS_MUST_NOT_APPEAR');
      expect(allValues).not.toContain('HDFCBK');
    },
  );

  it('formats DEPENDENCY_MISSING_AFTER_RESOLUTION clearly', () => {
    const invalidated: InvalidatedDependentAction = {
      actionId: ACT_1,
      missingDependency: formatSyncAggregateKey('account', 'acc-deleted-99'),
      errorCode: 'DEPENDENCY_MISSING_AFTER_RESOLUTION',
      errorMessage: 'Required record account:acc-deleted-99 no longer exists',
    };

    const presented = presentInvalidatedDependentAction(invalidated);
    expect(presented.missingEntityLabel).toBe('Account');
    expect(presented.explanation).toContain('blocked');
    expect(presented.explanation).toContain('account');
    expect(presented.explanation).toContain('no longer exists');
  });
});
