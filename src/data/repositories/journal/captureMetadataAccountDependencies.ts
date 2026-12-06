import type JournalMetadata from '@/src/data/models/JournalMetadata';
import { readCaptureMetadata } from '@/src/domain/transaction-intelligence/captureMetadata';
import { formatSyncAggregateKey, type SyncAggregateKey } from '@/src/services/sync/outboxContracts';

/** Account aggregates referenced by captured metadata allocations and uncategorized splits. */
export function collectCaptureMetadataAccountDependencies(
  rows: readonly JournalMetadata[],
): SyncAggregateKey[] {
  const deps: SyncAggregateKey[] = [];
  for (const row of rows) {
    const capture = readCaptureMetadata(row.metadataJson);
    if (!capture) continue;
    for (const allocation of capture.allocations) {
      deps.push(formatSyncAggregateKey('account', allocation.accountId));
    }
    for (const accountId of capture.uncategorizedAccountIds ?? []) {
      deps.push(formatSyncAggregateKey('account', accountId));
    }
  }
  return deps;
}
