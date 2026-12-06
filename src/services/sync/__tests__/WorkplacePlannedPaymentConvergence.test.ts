import { database } from '@/src/data/database/Database';
import Journal from '@/src/data/models/Journal';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { syncPullApplyRepository } from '@/src/data/repositories/SyncPullApplyRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  formatSyncAggregateKey,
  parseSyncActionId,
  type CloudUserId,
  type DeviceEnrollmentId,
} from '@/src/domain/sync/writeBundle';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { JournalDisplayType, JournalStatus } from '@/src/types/enums';
import { plannedOccurrenceJournalId } from '@/src/domain/planned-payment/occurrenceIdentity';
import { asJournalId, asPlannedPaymentId, asWorkplaceId } from '@/src/types/ids';
import { enqueueSyncWrite, journalRow } from '@/src/testing/syncFixtures';
import { retargetOccurrenceBundle } from '@/src/services/planned-payment/plannedOccurrenceConvergence';

test('scheduled occurrence identity is deterministic and scoped by workplace, plan, and day', () => {
  const workplace = asWorkplaceId('workplace');
  const plan = asPlannedPaymentId('plan');
  const day = 1796256000000;
  const id = plannedOccurrenceJournalId(workplace, plan, day);
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(plannedOccurrenceJournalId(workplace, plan, day)).toBe(id);
  expect(
    new Set([
      id,
      plannedOccurrenceJournalId(asWorkplaceId('other'), plan, day),
      plannedOccurrenceJournalId(workplace, asPlannedPaymentId('another'), day),
      plannedOccurrenceJournalId(workplace, plan, day + 86400000),
    ]).size,
  ).toBe(4);
});

test('retargets explicit legacy journal IDs without rewriting text or unrelated journals', () => {
  const legacy = journalRow('old appears in the description', 'old');
  const reversal = { ...journalRow('reversal', 'reversal'), originalJournalId: legacy.id };
  const bundle = { entities: { journals: [legacy, reversal] }, tombstones: [] };
  const result = retargetOccurrenceBundle(bundle, {
    plannedPaymentId: 'plan',
    occurrenceDayMs: 100,
    proposedJournalId: 'old',
    canonicalJournalId: 'canonical',
  });
  expect(result.entities.journals).toEqual([
    { ...legacy, id: 'canonical' },
    { ...reversal, originalJournalId: 'canonical' },
  ]);
  expect(bundle.entities.journals[0].id).toBe('old');
});

test('applies the server resolution and rewrites queued legacy references against the canonical revision', async () => {
  await resetDatabase();
  const workplaceId = asWorkplaceId('workplace');
  const proposedJournalId = asJournalId('legacy');
  const canonicalJournalId = asJournalId('canonical');
  const canonicalKey = formatSyncAggregateKey('journal', canonicalJournalId);
  await workplaceSyncStateRepository.advanceCheckpoint(workplaceId, 1, {
    entityRevisions: { [canonicalKey]: 4 },
  });
  await database.write(() =>
    database.batch(
      database.get<Journal>('journals').prepareCreate(row => {
        row._raw.id = proposedJournalId;
        row.workplaceId = workplaceId;
        row.journalDate = 100;
        row.currencyCode = 'INR';
        row.status = JournalStatus.POSTED;
        row.displayType = JournalDisplayType.EXPENSE;
      }),
    ),
  );
  const edit = await enqueueSyncWrite({
    workplaceId,
    primaryAggregateKey: formatSyncAggregateKey('journal', proposedJournalId),
    bundle: {
      entities: { journals: [journalRow('Edited', proposedJournalId, workplaceId)] },
      tombstones: [],
    },
  });
  await syncPullApplyRepository.applyPulledPage({
    workplaceId,
    nextSeq: 2,
    syncedAt: 120,
    entries: [
      {
        actionId: parseSyncActionId('218f7c20-0001-7000-8000-000000000001'),
        serverSeq: 2,
        actingUserId: 'user' as CloudUserId,
        originDeviceId: 'device' as DeviceEnrollmentId,
        clientEditedAt: 100,
        serverAcceptedAt: 110,
        revisions: {},
        entities: {},
        tombstones: [],
        auditLogs: [],
        occurrenceResolutions: [
          {
            plannedPaymentId: 'plan',
            occurrenceDayMs: 100,
            proposedJournalId,
            canonicalJournalId,
          },
        ],
      },
    ],
  });
  expect(
    (await database.get<Journal>('journals').find(proposedJournalId)).deletedAt?.getTime(),
  ).toBe(110);
  expect(await syncOutboxRepository.findByActionId(workplaceId, edit.actionId)).toMatchObject({
    primaryAggregateKey: canonicalKey,
    baseRevisions: { [canonicalKey]: 4 },
    bundle: { entities: { journals: [{ id: canonicalJournalId, description: 'Edited' }] } },
  });
});
