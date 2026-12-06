import { conflictFixture, journalRow } from '@/src/testing/syncFixtures';
import { formatSyncAggregateKey } from '@/src/domain/sync/writeBundle';
import { presentSyncConflict, presentSyncConflicts } from '../syncConflictPresentation';

it('uses the matching journal row to label a compound edit', () => {
  const conflict = conflictFixture({ entityId: 'edited-journal' });
  conflict.proposedAction.bundle.entities.journals = [
    journalRow('Unrelated', 'other-journal'),
    journalRow('Edited coffee', 'edited-journal'),
  ];
  expect(presentSyncConflict(conflict)).toMatchObject({
    entityType: 'journal',
    recordTitle: 'Edited coffee',
    proposedActionLabel: 'Edit',
    isCloudDeleted: false,
  });
});

it('recognizes remote soft deletions and hard tombstones', () => {
  const journal = conflictFixture({ entityId: 'edited-journal' });
  journal.acceptedState.entities.journals = [
    { ...journalRow('Coffee', 'edited-journal'), deletedAt: 101 },
  ];
  expect(presentSyncConflict(journal)?.isCloudDeleted).toBe(true);
  const budget = conflictFixture({ entityType: 'budget', entityId: 'budget-1' });
  budget.acceptedState.tombstones = [
    { entityType: 'budget', entityId: 'budget-1', workplaceId: budget.workplaceId, deletedAt: 100 },
  ];
  expect(presentSyncConflict(budget)?.isCloudDeleted).toBe(true);
});

it('omits append-only audit rows', () => {
  expect(
    presentSyncConflicts([
      conflictFixture({
        entityType: 'audit',
        entityId: 'audit-1',
        aggregateKey: formatSyncAggregateKey('audit', 'audit-1'),
      }),
    ]),
  ).toEqual([]);
});
