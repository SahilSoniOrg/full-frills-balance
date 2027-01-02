import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { collectQueryOrderingParityFindings } from '../check-query-ordering-parity.mjs';
import { createTempFixtureRoot } from './temp-fixture.mjs';

function fixtureRoot(t, source) {
  const root = createTempFixtureRoot(t, 'query-ordering-parity-');
  const directory = path.join(root, 'src/data/repositories/raw');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'FixtureQueries.ts'), source);
  return root;
}

test('accepts matching SQL and ORM tie-breakers', t => {
  const root = fixtureRoot(
    t,
    `
      const sql = 'ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC';
      query(Q.sortBy('transaction_date', Q.desc), Q.sortBy('created_at', Q.desc), Q.sortBy('id', Q.desc));
    `,
  );

  assert.deepEqual(collectQueryOrderingParityFindings(root), []);
});

test('rejects a missing ORM id tie-breaker', t => {
  const root = fixtureRoot(
    t,
    `
      const sql = 'ORDER BY t.transaction_date ASC, t.created_at ASC, t.id ASC';
      query(Q.sortBy('transaction_date', Q.asc), Q.sortBy('created_at', Q.asc));
    `,
  );

  assert.equal(collectQueryOrderingParityFindings(root).length, 1);
});

test('checks the single-pass balance comparison including the final id direction', t => {
  const root = fixtureRoot(t, `
    import { isLaterBalanceRow } from '../transaction/latestBalanceRow';
    const sql = 'ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC';
    if (isLaterBalanceRow(row, previous)) latest.set(row.account_id, row);
  `);
  const directory = path.join(root, 'src/data/repositories/transaction');
  fs.mkdirSync(directory, { recursive: true });
  const helper = path.join(directory, 'latestBalanceRow.ts');
  const source = `function isLaterBalanceRow(row, previous): boolean {
    if (row.transaction_date !== previous.transaction_date)
      return row.transaction_date > previous.transaction_date;
    if (row.created_at !== previous.created_at) return row.created_at > previous.created_at;
    return row.id > previous.id;
  }`;
  fs.writeFileSync(helper, source);
  assert.deepEqual(collectQueryOrderingParityFindings(root), []);
  fs.writeFileSync(helper, source.replace('row.id >', 'row.id <'));
  assert.equal(collectQueryOrderingParityFindings(root).length, 1);
});
