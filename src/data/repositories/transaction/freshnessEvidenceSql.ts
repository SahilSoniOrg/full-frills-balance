/** Recent journals cover busy accounts. For older accounts, search only that account's lines. */
export function freshnessEvidenceSql(accountCount: number): string {
  if (accountCount < 1 || accountCount > 100 || !Number.isInteger(accountCount)) {
    throw new Error('Freshness evidence requires 1 to 100 accounts');
  }
  const activeJournals = `
    SELECT id, journal_date FROM journals
    WHERE workplace_id = (SELECT workplace_id FROM params)
      AND deleted_at IS NULL AND _status IS NOT 'deleted'
      AND status = ? AND journal_date <= (SELECT cutoff FROM params)`;
  const eligibleLine = `
    t.workplace_id = p.workplace_id AND t.account_id = r.account_id
    AND t.deleted_at IS NULL AND t._status IS NOT 'deleted'
    AND t.transaction_date BETWEEN 0 AND p.cutoff`;
  return `
    WITH requested(account_id) AS (VALUES ${Array(accountCount).fill('(?)').join(',')}),
         params(workplace_id, cutoff) AS (VALUES (?, ?)),
         recent AS (
           ${activeJournals} UNION ALL ${activeJournals}
           ORDER BY journal_date DESC LIMIT 64
         )
    SELECT r.account_id AS accountId, COALESCE(
      (SELECT MAX(j.journal_date) FROM recent j
       CROSS JOIN transactions t ON t.journal_id = j.id WHERE ${eligibleLine}),
      (SELECT MAX(j.journal_date) FROM transactions t
       CROSS JOIN journals j ON j.id = t.journal_id WHERE ${eligibleLine}
         AND j.workplace_id = p.workplace_id AND j.status IN (?, ?)
         AND j.deleted_at IS NULL AND j._status IS NOT 'deleted'
         AND j.journal_date <= p.cutoff)
    ) AS latestAt
    FROM requested r CROSS JOIN params p`;
}
