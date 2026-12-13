import { ACTIVE_JOURNAL_STATUSES } from '@/src/domain/journal/journalStatus';
import { rawSqlExecutor } from '@/src/data/repositories/raw/RawSqlExecutor';
import { fetchSequentiallyInChunks } from '@/src/data/repositories/fetchSequentiallyInChunks';
import type { WorkplaceId } from '@/src/types/ids';
import { freshnessEvidenceSql } from './freshnessEvidenceSql';

type EvidenceRow = { accountId: string; latestAt: number | null };

/** Null means the adapter does not support SQL and the caller must use its model fallback. */
export async function findLatestAccountEvidence(
  workplaceId: WorkplaceId,
  accountIds: readonly string[],
  asOf: number,
): Promise<Map<string, number> | null> {
  if (accountIds.length === 0) return new Map();
  let unsupported = false;
  const rows = await fetchSequentiallyInChunks(accountIds, async chunk => {
    if (unsupported) return [];
    const result = await rawSqlExecutor.query<EvidenceRow>(freshnessEvidenceSql(chunk.length), [
      ...chunk,
      workplaceId,
      asOf,
      ...ACTIVE_JOURNAL_STATUSES,
      ...ACTIVE_JOURNAL_STATUSES,
    ]);
    if (result === null) unsupported = true;
    return result ?? [];
  });
  if (unsupported) return null;
  const evidence = new Map<string, number>();
  for (const row of rows) {
    if (row.latestAt != null && Number.isFinite(row.latestAt)) {
      evidence.set(row.accountId, row.latestAt);
    }
  }
  return evidence;
}
