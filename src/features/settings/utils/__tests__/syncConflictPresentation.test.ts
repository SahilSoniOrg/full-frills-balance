import type { SyncConflictRecord } from '@/src/services/sync/WorkplaceConflictResolutionService';
import {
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

  it('summarizes conflicts without field-diff rows or raw payload JSON', () => {
    const conflict = makeConflict({
      entityType: 'journal',
      entityId: 'jrn-coffee',
      acceptedState: {
        journal: {
          id: 'jrn-coffee',
          description: 'Coffee',
          totalAmount: 250,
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
          },
        },
      },
    });

    const presented = presentSyncConflict(conflict);
    expect(presented).not.toBeNull();
    expect(presented?.entityLabel).toBe('Transaction');
    expect(presented?.recordTitle).toBe('Blue Tokai Coffee');
    expect(presented?.isCloudDeleted).toBe(false);
    expect(presented?.proposedActionLabel).toBe('Upsert');

    const serialized = JSON.stringify(presented);
    expect(serialized).not.toContain('SHOULD_NEVER_RENDER');
    expect(serialized).not.toContain('metadataJson');
    expect(serialized).not.toContain('totalAmount');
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
    expect(presented?.recordTitle).toBe('Dinner');
  });

  it.each<[SyncEntityType, SyncActionKind, Record<string, unknown>, Record<string, unknown>]>([
    [
      'workplace',
      'workplace.update',
      { workplace: { id: WP, name: 'Personal', defaultCurrencyCode: 'INR', icon: 'briefcase' } },
      { workplace: { id: WP, name: 'Home', defaultCurrencyCode: 'USD', icon: 'home' } },
    ],
    [
      'account',
      'account.upsert',
      { account: { id: 'acc-1', name: 'HDFC', accountType: 'ASSET', currencyCode: 'INR' } },
      { account: { id: 'acc-1', name: 'HDFC Savings', accountType: 'ASSET', currencyCode: 'INR' } },
    ],
    [
      'inbox_record',
      'inbox_record.upsert',
      {
        inboxRecord: {
          id: 'inb-1',
          channel: 'sms',
          parsedMerchant: 'Swiggy',
          rawBody: 'RAW_SMS_MUST_NOT_APPEAR',
        },
      },
      {
        inboxRecord: {
          id: 'inb-1',
          channel: 'sms',
          parsedMerchant: 'Swiggy',
          processingStatus: 'dismissed',
        },
      },
    ],
  ])(
    'presents %s conflicts as summary cards without raw JSON',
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
      expect(presented!.proposedActionLabel.length).toBeGreaterThan(0);
      expect(presented!).not.toHaveProperty('comparisons');
      const serialized = JSON.stringify(presented);
      expect(serialized).not.toContain('RAW_SMS_MUST_NOT_APPEAR');
    },
  );
});
