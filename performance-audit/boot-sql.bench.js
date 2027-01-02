/* global jest, expect, test */
// Exercise the native SQL text against an in-memory database, without replacing the app database.
import { DatabaseSync } from 'node:sqlite';
import { performance as clock } from 'node:perf_hooks';
import { encodeSchema } from '@nozbe/watermelondb/adapters/sqlite/encodeSchema';
import { schema } from '@/src/data/database/schema';
import { rawSqlExecutor } from '@/src/data/repositories/raw/RawSqlExecutor';
import { accountListMetricsQueries } from '@/src/data/repositories/account/AccountListMetricsQueries';
import { journalObserveQueries } from '@/src/data/repositories/journal/JournalObserveQueries';
import { findLatestAccountEvidence } from '@/src/data/repositories/transaction/freshnessEvidence';
import { AccountType, JournalStatus, TransactionType } from '@/src/types/enums';

test.each([100, 1000, 5000, 25000])(
  'SQLite startup reads with %i journals',
  async n => {
    const db = new DatabaseSync(':memory:');
    const query = jest
      .spyOn(rawSqlExecutor, 'query')
      .mockImplementation(async (sql, args) => db.prepare(sql).all(...args));
    try {
      db.exec(encodeSchema(schema));
      const ids = Array.from({ length: 30 }, (_, i) => 'a' + i);
      const day = 86400000;
      const now = Date.UTC(2026, 11, 31, 23, 59, 59);
      const account = db.prepare(
        "INSERT INTO accounts(id,name,account_type,currency_code,workplace_id,_status) VALUES (?,?,?,'USD','boot','synced')",
      );
      const journal = db.prepare(
        "INSERT INTO journals(id,status,journal_date,created_at,updated_at,workplace_id,_status) VALUES (?,?,?,?,?,'boot','synced')",
      );
      const line = db.prepare(
        "INSERT INTO transactions(id,journal_id,account_id,transaction_date,created_at,amount,transaction_type,running_balance,workplace_id,_status) VALUES (?,?,?,?,?,10,?,100,'boot','synced')",
      );
      db.exec('BEGIN');
      for (const id of ids) account.run(id, id, AccountType.ASSET);
      for (let i = 0; i < n; i++) {
        const t = now - (i * day) / 10;
        journal.run('j' + i, JournalStatus.POSTED, t, t, t);
        line.run('c' + i, 'j' + i, ids[i % ids.length], t, t, TransactionType.CREDIT);
        line.run('d' + i, 'j' + i, ids[(i + 1) % ids.length], t, t, TransactionType.DEBIT);
      }
      db.exec('COMMIT');
      for (let run = 0; run <= 12; run++) {
        const t = clock.now();
        const stamp = await journalObserveQueries.fetchActiveJournalLedgerStamp('boot');
        const a = clock.now();
        const evidence = await findLatestAccountEvidence('boot', ids, now);
        const b = clock.now();
        const items = await accountListMetricsQueries.getAccountListItemsRaw(
          Date.UTC(2026, 11, 1),
          now,
          'boot',
        );
        const c = clock.now();
        expect(stamp.latestActiveJournalAt).toBe(now);
        expect(evidence.size).toBe(ids.length);
        expect(items).toHaveLength(ids.length);
        expect(items.every(row => row.direct_balance === 100)).toBe(true);
        console.log(
          'SQL',
          JSON.stringify({
            n,
            run,
            stamp: +(a - t).toFixed(3),
            evidence: +(b - a).toFixed(3),
            accounts: +(c - b).toFixed(3),
          }),
        );
      }
    } finally {
      query.mockRestore();
      db.close();
    }
  },
  60000,
);
