import { recordWrite } from '@/src/data/repositories/syncEntities';
import { conflictFixture, journalPayload } from '@/src/testing/syncFixtures';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SyncWorkplacePayload } from '@/src/domain/sync/records';
import { asWorkplaceId } from '@/src/types/ids';
import { presentSyncConflicts } from '../syncConflictPresentation';

function presentOne(conflict: Parameters<typeof presentSyncConflicts>[0][number]) {
  return presentSyncConflicts([conflict])[0];
}

it('uses the proposed journal payload to label an edit', () => {
  const conflict = conflictFixture({
    entityId: 'edited-journal',
    recordKey: formatRecordKey('journal', 'edited-journal'),
    proposed: { deleted: false, payload: journalPayload('Edited coffee', 'edited-journal') },
  });
  expect(presentOne(conflict)).toMatchObject({
    entityType: 'journal',
    recordTitle: 'Edited coffee',
    proposedActionLabel: 'Edited',
    isCloudDeleted: false,
  });
});

it('recognizes accepted deletions', () => {
  const journal = conflictFixture({
    acceptedDeleted: true,
    acceptedPayloadJson: JSON.stringify({
      ...journalPayload('Coffee', 'journal-1'),
      deletedAt: 101,
    }),
  });
  expect(presentOne(journal)?.isCloudDeleted).toBe(true);
  const budget = conflictFixture({
    entityType: 'budget',
    entityId: 'budget-1',
    recordKey: formatRecordKey('budget', 'budget-1'),
    acceptedDeleted: true,
  });
  expect(presentOne(budget)?.isCloudDeleted).toBe(true);
});

it('presents open_item conflicts so they are never hidden from review', () => {
  const presented = presentOne(
    conflictFixture({
      entityType: 'open_item',
      recordKey: formatRecordKey('open_item', 'item-1'),
      entityId: 'item-1',
    }),
  );
  expect(presented).toMatchObject({
    entityType: 'open_item',
    entityLabel: 'Open balance item',
    supportsKeepMine: false,
  });
});

it('presents conflicting Space names and currencies for review', () => {
  const cloud: SyncWorkplacePayload = {
    id: asWorkplaceId('workplace-1'),
    name: 'Cloud Conflict Name',
    icon: 'briefcase',
    defaultCurrencyCode: 'USD',
    createdAt: 100,
    updatedAt: 200,
  };
  const local: SyncWorkplacePayload = {
    ...cloud,
    name: 'Local Conflict Name',
    icon: 'wallet',
    defaultCurrencyCode: 'INR',
  };
  const conflict = conflictFixture({
    entityType: 'workplace',
    entityId: 'workplace-1',
    recordKey: formatRecordKey('workplace', 'workplace-1'),
    acceptedPayloadJson: JSON.stringify(cloud),
    proposed: { deleted: false, payload: local },
  });

  const [presented] = presentSyncConflicts(
    [conflict],
    [
      {
        workplaceId: conflict.workplaceId,
        actionId: conflict.actionId,
        sequenceNum: 1,
        status: 'conflicted',
        writes: [
          {
            recordKey: formatRecordKey('workplace', 'workplace-1'),
            baseRevision: 1,
            deleted: false,
            payload: local,
          },
        ],
        attemptCount: 1,
        nextRetryAt: null,
        lastErrorCode: null,
        lastErrorMessage: null,
        serverSeq: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  );
  expect(presented).toMatchObject({
    entityType: 'workplace',
    entityLabel: 'Space details',
    recordTitle: 'Local Conflict Name',
    supportsKeepMine: true,
    fields: [
      { label: 'Name', cloudValue: 'Cloud Conflict Name', localValue: 'Local Conflict Name' },
      { label: 'Icon', cloudValue: 'briefcase', localValue: 'wallet' },
      { label: 'Default currency', cloudValue: 'USD', localValue: 'INR' },
    ],
  });
});

it('distinguishes a new returning-device record from a cloud deletion', () => {
  const conflict = presentOne(
    conflictFixture({
      conflictReason: 'returning_device',
      acceptedRevision: 0,
      acceptedDeleted: true,
      acceptedPayloadJson: null,
      proposedBaseRevision: null,
      proposed: { deleted: false, payload: journalPayload() },
    }),
  );
  expect(conflict?.reasonBadge).toBe('Saved on this device');
  expect(conflict?.isCloudDeleted).toBe(false);
  expect(conflict?.fields[0].cloudValue).toBe('Not in cloud');
});

it('reviews activity with its journals and summarizes standalone history without raw metadata', () => {
  const journal = conflictFixture({ conflictReason: 'returning_device' });
  const second = conflictFixture({
    conflictId: 'second',
    conflictReason: 'returning_device',
    recordKey: formatRecordKey('journal', 'second'),
    entityId: 'second',
    proposed: { deleted: false, payload: journalPayload('Lunch', 'second') },
  });
  const activity = conflictFixture({
    conflictId: 'activity',
    conflictReason: 'returning_device',
    entityType: 'audit_log',
    entityId: 'log',
    recordKey: formatRecordKey('audit_log', 'log'),
    acceptedDeleted: true,
    acceptedRevision: 0,
    acceptedPayloadJson: null,
    proposed: {
      deleted: false,
      payload: {
        id: 'log',
        workplaceId: journal.workplaceId,
        entityType: 'journal',
        entityId: 'journal-1',
        action: 'CREATE',
        changes: '{"privateMetadata":42}',
        timestamp: 100,
        createdAt: 100,
        source: null,
        eventType: null,
        correlationId: null,
      },
    },
  });
  for (const rows of [[activity, journal, second], [activity]]) {
    const cards = presentSyncConflicts(rows, [
      {
        workplaceId: journal.workplaceId,
        actionId: journal.actionId,
        sequenceNum: 1,
        status: 'conflicted',
        writes: rows.map(row => recordWrite(row.recordKey, false, row.proposed!.payload)),
        attemptCount: 1,
        nextRetryAt: null,
        lastErrorCode: 'returning_device',
        lastErrorMessage: null,
        serverSeq: null,
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    expect(cards).toHaveLength(1);
    const [card] = cards;
    expect(card.reviewable).toBe(true);
    expect(card.applyTogether).toBe(rows.length > 1);
    expect(card.entityType).toBe(rows.length > 1 ? 'journal' : 'audit_log');
    const details = JSON.stringify([card.fields, card.scopeDetails]);
    expect(details).not.toContain('privateMetadata');
    expect(details).toContain('CREATE');
    if (rows.length > 1) expect(details).toContain('Lunch');
  }
});
