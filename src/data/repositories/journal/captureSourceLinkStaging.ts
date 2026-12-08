import { database } from '@/src/data/database/Database';
import Journal from '@/src/data/models/Journal';
import JournalMetadata from '@/src/data/models/JournalMetadata';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import {
  readCaptureMetadata,
  withCaptureMetadata,
  type CaptureSourceObservation,
} from '@/src/domain/transaction-intelligence/captureMetadata';
import {
  addJournalCaptureSources,
  hasJournalCaptureMetadataWrite,
  stageJournalCaptureMetadataWrite,
  type AccountingWriteSession,
  queueModelUpdate,
} from '@/src/data/repositories/AccountingWriteSession';
import { applyJournalMetadataProjections } from '@/src/data/repositories/journal/journalMetadataProjections';
import type { JournalId, WorkplaceId } from '@/src/types/ids';
import { Q } from '@nozbe/watermelondb';

/** True when this observation is already attached to the journal via capture sources or inbox. */
export async function journalAlreadyHasCaptureSource(
  workplaceId: WorkplaceId,
  journalId: JournalId,
  source: CaptureSourceObservation,
): Promise<boolean> {
  const [metadataRows, inboxRows] = await Promise.all([
    database.collections
      .get<JournalMetadata>('journal_metadata')
      .query(Q.where('journal_id', journalId), Q.where('workplace_id', workplaceId))
      .fetch(),
    database.collections
      .get<TransactionInboxRecord>('transaction_inbox_records')
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('device_source_id', source.sourceId),
        Q.where('linked_journal_id', journalId),
      )
      .fetch(),
  ]);
  if (inboxRows.length > 0) return true;
  const capture = metadataRows.map(row => readCaptureMetadata(row.metadataJson)).find(Boolean);
  return (
    capture?.sources.some(
      existing => existing.channel === source.channel && existing.sourceId === source.sourceId,
    ) === true
  );
}

/** Adds source evidence to the session accumulator; the session emits one metadata write per row. */
export async function stageLinkedCaptureSource(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalId: JournalId,
  source: CaptureSourceObservation,
): Promise<void> {
  addJournalCaptureSources(session, workplaceId, journalId, [source]);
  if (hasJournalCaptureMetadataWrite(session, workplaceId, journalId)) return;

  // Same-session creates are not queryable yet; sources stay on the accumulator for any
  // writer already staged by put. Linking without existing capture metadata is a no-op write.
  const journals = await database.collections
    .get<Journal>('journals')
    .query(
      Q.where('id', journalId),
      Q.where('workplace_id', workplaceId),
      Q.where('deleted_at', Q.eq(null)),
    )
    .fetch();
  if (journals.length === 0) return;

  const rows = await database.collections
    .get<JournalMetadata>('journal_metadata')
    .query(Q.where('journal_id', journalId), Q.where('workplace_id', workplaceId))
    .fetch();
  const metadata = rows.find(row => readCaptureMetadata(row.metadataJson));
  if (!metadata) return;

  stageJournalCaptureMetadataWrite(
    session,
    workplaceId,
    journalId,
    metadata.id,
    metadata.metadataJson,
    metadataJson => [
      queueModelUpdate(metadata, record => {
        record.metadataJson = metadataJson;
        applyJournalMetadataProjections(record);
        record.updatedAt = new Date();
      }),
    ],
    { syncEligible: source.channel !== 'email' },
  );
}

/** Removes one observation from journal capture metadata when present. */
export async function stageUnlinkedCaptureSource(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  journalId: JournalId,
  source: Pick<CaptureSourceObservation, 'channel' | 'sourceId'>,
): Promise<void> {
  if (hasJournalCaptureMetadataWrite(session, workplaceId, journalId)) return;

  const rows = await database.collections
    .get<JournalMetadata>('journal_metadata')
    .query(Q.where('journal_id', journalId), Q.where('workplace_id', workplaceId))
    .fetch();
  const metadata = rows.find(row => readCaptureMetadata(row.metadataJson));
  if (!metadata) return;

  const capture = readCaptureMetadata(metadata.metadataJson);
  if (!capture) return;
  const nextSources = capture.sources.filter(
    existing => !(existing.channel === source.channel && existing.sourceId === source.sourceId),
  );
  if (nextSources.length === capture.sources.length) return;

  const nextJson = withCaptureMetadata(metadata.metadataJson, {
    ...capture,
    sources: nextSources,
  });
  stageJournalCaptureMetadataWrite(
    session,
    workplaceId,
    journalId,
    metadata.id,
    // Writer base is already filtered; empty session accumulator leaves it unchanged.
    nextJson,
    metadataJson => [
      queueModelUpdate(metadata, record => {
        record.metadataJson = metadataJson;
        applyJournalMetadataProjections(record);
        record.updatedAt = new Date();
      }),
    ],
    { syncEligible: source.channel !== 'email' },
  );
}
