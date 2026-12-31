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
