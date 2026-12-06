import { formatSyncAggregateKey, type SyncAggregateKey } from '@/src/domain/sync/writeBundle';
import type { SyncOutboxActionRecord } from '@/src/services/sync/outboxContracts';

function writtenKeys(action: SyncOutboxActionRecord): SyncAggregateKey[] {
  return [
    ...action.aggregateKeys,
    ...(action.bundle.entities.openItems ?? []).map(row =>
      formatSyncAggregateKey('open_item', row.id),
    ),
    ...(action.bundle.entities.transactions ?? []).map(row =>
      formatSyncAggregateKey('transaction', row.id),
    ),
  ];
}

export function selectEligibleOutboxBatch(
  actions: readonly SyncOutboxActionRecord[],
  now: number,
  force: boolean,
  limit: number,
): SyncOutboxActionRecord[] {
  const earliestWriter = new Map<SyncAggregateKey, SyncOutboxActionRecord>();
  for (const action of actions) {
    for (const key of writtenKeys(action)) {
      if (!earliestWriter.has(key)) earliestWriter.set(key, action);
    }
  }
  const batch: SyncOutboxActionRecord[] = [];
  for (const action of actions) {
    if (
      action.status !== 'pending' ||
      (!force && action.nextRetryAt !== null && action.nextRetryAt > now)
    )
      continue;
    if (writtenKeys(action).some(key => earliestWriter.get(key) !== action)) continue;
    if (
      action.dependencies.some(key => {
        const writer = earliestWriter.get(key);
        if (!writer || writer === action) return false;
        return writer.sequenceNum < action.sequenceNum || writer.baseRevisions[key] == null;
      })
    )
      continue;
    batch.push(action);
    if (batch.length === limit) break;
  }
  return batch;
}
