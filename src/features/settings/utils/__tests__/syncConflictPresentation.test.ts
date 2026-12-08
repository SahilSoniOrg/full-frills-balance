import { conflictFixture, journalPayload } from '@/src/testing/syncFixtures';
import { formatRecordKey } from '@/src/domain/sync/keys';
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
    proposedActionLabel: 'Edit',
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
    supportsDeletionReinstatement: true,
    supportsKeepMine: true,
  });
});
