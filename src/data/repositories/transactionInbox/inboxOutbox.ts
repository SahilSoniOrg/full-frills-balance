import AuditLog from '@/src/data/models/AuditLog';
import TransactionInboxRecord from '@/src/data/models/TransactionInboxRecord';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import type { SyncInboxRecordUpsertPayload } from '@/src/services/sync/contractValidator';
import {
  isEmailAuditChanges,
  serializeSyncAuditEvent,
  serializeSyncInboxRecord,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

interface WorkplaceStagedInboxModels {
  recordsById: Map<string, TransactionInboxRecord>;
  auditLogsByRecordId: Map<string, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedInboxModels {
  return {
    recordsById: new Map(),
    auditLogsByRecordId: new Map(),
  };
}

function appendToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedInboxModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedInboxModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedInboxModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof TransactionInboxRecord) {
      if (model.channel !== 'sms' && model.channel !== 'voice') continue;
      ensure(model.workplaceId).recordsById.set(model.id, model);
    } else if (
      model instanceof AuditLog &&
      model.entityType === 'transaction_inbox_record' &&
      !isEmailAuditChanges(model.changes)
    ) {
      appendToMapArray(ensure(model.workplaceId).auditLogsByRecordId, model.entityId, model);
    }
  }

  return byWorkplace;
}

function collectInboxAuditEvents(
  bucket: WorkplaceStagedInboxModels,
  recordId: string,
  now: number,
): SyncAuditEventPayload[] {
  const rawLogs = bucket.auditLogsByRecordId.get(recordId) ?? [];
  return dedupeById(rawLogs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

/**
 * Builds standalone `inbox_record.upsert` outbox inputs for eligible SMS and voice
 * `TransactionInboxRecord` writes not already bundled in a `journal.*` action.
 * Email-channel rows and `DeviceSmsInboxRecord` rows are strictly excluded.
 */
export function buildInboxRecordOutboxInputsByWorkplaceSync(params: {
  operations: readonly Model[];
  claimedInboxRecordIds?: ReadonlySet<string>;
  clientEditedAt?: number;
}): Map<WorkplaceId, EnqueueSyncOutboxActionInput[]> {
  const { operations, claimedInboxRecordIds = new Set(), clientEditedAt } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);
  if (modelsByWorkplace.size === 0) return new Map();

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();

  for (const [workplaceId, bucket] of modelsByWorkplace) {
    const inputs: EnqueueSyncOutboxActionInput[] = [];
    for (const [recordId, record] of bucket.recordsById) {
      if (claimedInboxRecordIds.has(recordId)) continue;
      const serialized = serializeSyncInboxRecord(record, now);
      if (!serialized) continue;
      const primaryKey = formatSyncAggregateKey('inbox_record', record.id);
      const dependencies: SyncAggregateKey[] = record.linkedJournalId
        ? [formatSyncAggregateKey('journal', record.linkedJournalId)]
        : [];
      const payload: SyncInboxRecordUpsertPayload = {
        inboxRecord: serialized,
      };
      inputs.push({
        workplaceId,
        kind: 'inbox_record.upsert',
        primaryAggregateKey: primaryKey,
        aggregateKeys: [primaryKey],
        dependencies,
        payload,
        auditEvents: collectInboxAuditEvents(bucket, record.id, now),
        clientEditedAt: now,
      });
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return inputsByWorkplace;
}

export function prepareInboxRecordOutboxOperationsSync(params: {
  operations: readonly Model[];
  outboxContextByWorkplace: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  claimedInboxRecordIds?: ReadonlySet<string>;
  clientEditedAt?: number;
}): Model[] {
  const inputsByWorkplace = buildInboxRecordOutboxInputsByWorkplaceSync(params);
  return prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, params.outboxContextByWorkplace);
}
