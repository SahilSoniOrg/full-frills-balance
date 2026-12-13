import { schema } from '@/src/data/database/schema';
import { runMigrationSqlFixture } from '@/src/data/database/__tests__/migrationSqlHarness';
import { rawSqlExecutor } from '@/src/data/repositories/raw/RawSqlExecutor';
import {
  accountFreshnessFromEvidence,
  spendableAccountFreshness,
} from '@/src/services/simulation/booksFreshness';
import { asWorkplaceId } from '@/src/types/ids';
import { findLatestAccountEvidence } from '../freshnessEvidence';

it('executes the production SQL with the same evidence as the model scan', async () => {
  const query = jest.spyOn(rawSqlExecutor, 'query').mockResolvedValue([]);
  try {
    await findLatestAccountEvidence(asWorkplaceId('A'), ['a', 'b', 'empty'], 100);
    const result = runMigrationSqlFixture(
      `
for name, columns in payload['tables'].items(): create_table(name, columns)
db.executescript(payload['indexes'])
def ins(table, **v):
    v = dict({'_status': 'synced', '_changed': ''}, **v)
    db.execute('INSERT INTO '+table+' ('+','.join(v)+') VALUES ('+','.join('?' for _ in v)+')', list(v.values()))
for id, date, status, workplace, deleted, wmstatus in [
 ('old', 10, 'POSTED', 'A', None, 'synced'), ('reversal', 80, 'REVERSED', 'A', None, 'synced'),
 ('mismatch', 70, 'POSTED', 'A', None, 'synced'), ('futurejournal', 101, 'POSTED', 'A', None, 'synced'),
 ('futureleg', 99, 'POSTED', 'A', None, 'synced'), ('negativeleg', 98, 'POSTED', 'A', None, 'synced'),
 ('planned', 97, 'PLANNED', 'A', None, 'synced'), ('deletedjournal', 96, 'POSTED', 'A', 1, 'synced'),
 ('wdeletedjournal', 95, 'POSTED', 'A', None, 'deleted'), ('foreignjournal', 94, 'POSTED', 'B', None, 'synced'),
 ('deletedleg', 93, 'POSTED', 'A', None, 'synced'), ('wdeletedleg', 92, 'POSTED', 'A', None, 'synced'),
 ('foreignleg', 91, 'POSTED', 'A', None, 'synced'), ('boundary', 100, 'POSTED', 'A', None, 'synced')]:
 ins('journals', id=id, journal_date=date, status=status, workplace_id=workplace, deleted_at=deleted, _status=wmstatus)
for id, journal, account, date, workplace, deleted, wmstatus in [
 ('1','old','a',90,'A',None,'synced'), ('2','reversal','a',20,'A',None,'synced'),
 ('3','mismatch','b',1,'A',None,'synced'), ('4','futurejournal','a',90,'A',None,'synced'),
 ('5','futureleg','a',101,'A',None,'synced'), ('6','negativeleg','a',-1,'A',None,'synced'),
 ('7','planned','a',90,'A',None,'synced'), ('8','deletedjournal','a',90,'A',None,'synced'),
 ('9','wdeletedjournal','a',90,'A',None,'synced'), ('10','foreignjournal','a',90,'A',None,'synced'),
 ('11','deletedleg','a',90,'A',1,'synced'), ('12','wdeletedleg','a',90,'A',None,'deleted'),
 ('13','foreignleg','a',90,'B',None,'synced'), ('14','boundary','b',100,'A',None,'synced')]:
 ins('transactions', id=id, journal_id=journal, account_id=account, transaction_date=date, workplace_id=workplace, deleted_at=deleted, _status=wmstatus)
# Push A's evidence outside the recent journal window without changing B's latest date.
for n in range(70):
 ins('journals', id='other'+str(n), journal_date=95, status='POSTED', workplace_id='A', deleted_at=None, _status='synced')
db.row_factory = sqlite3.Row
print(json.dumps([dict(row) for row in db.execute(payload['query']['sql'], payload['query']['args'])]))
`,
      {
        tables: Object.fromEntries(
          Object.entries(schema.tables).map(([name, table]) => [name, table.columnArray]),
        ),
        indexes: schema.unsafeSql?.('', 'setup'),
        query: { sql: query.mock.calls[0][0], args: query.mock.calls[0][1] },
      },
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const rows = JSON.parse(result.stdout);
    expect(rows).toEqual([
      { accountId: 'a', latestAt: 80 },
      { accountId: 'b', latestAt: 100 },
      { accountId: 'empty', latestAt: null },
    ]);
    const accounts = [
      { id: 'a', name: 'A', reconciledAt: new Date(85) },
      { id: 'b', name: 'B', reconciledAt: new Date(101) },
      { id: 'empty', name: 'Empty', reconciledAt: new Date(NaN) },
    ];
    query.mockResolvedValueOnce(rows);
    const actual = accountFreshnessFromEvidence(
      accounts,
      (await findLatestAccountEvidence(asWorkplaceId('A'), ['a', 'b', 'empty'], 100))!,
      100,
    );
    const baseline = spendableAccountFreshness(
      accounts,
      [
        { accountId: 'a', journalId: 'old', transactionDate: 90 },
        { accountId: 'a', journalId: 'reversal', transactionDate: 20 },
        { accountId: 'b', journalId: 'boundary', transactionDate: 100 },
      ],
      [
        { id: 'old', status: 'POSTED', journalDate: 10 },
        { id: 'reversal', status: 'REVERSED', journalDate: 80 },
        { id: 'boundary', status: 'POSTED', journalDate: 100 },
      ],
      100,
    );
    expect(actual).toEqual(baseline);
    expect(actual.map(x => x.latestEvidenceAt)).toEqual([85, 100, null]);
  } finally {
    query.mockRestore();
  }
});

it('chunks account requests and reports unsupported adapters for the web fallback', async () => {
  const query = jest.spyOn(rawSqlExecutor, 'query').mockResolvedValue([]);
  try {
    expect(
      await findLatestAccountEvidence(
        asWorkplaceId('A'),
        Array.from({ length: 201 }, (_, i) => `${i}`),
        100,
      ),
    ).toEqual(new Map());
    expect(query.mock.calls.map(([, args]) => args?.length)).toEqual([106, 106, 7]);
    query.mockReset().mockResolvedValue(null);
    expect(await findLatestAccountEvidence(asWorkplaceId('A'), ['a'], 100)).toBeNull();
    expect(await findLatestAccountEvidence(asWorkplaceId('A'), [], 100)).toEqual(new Map());
  } finally {
    query.mockRestore();
  }
});

it('keeps pre-epoch journal dates and omits accounts without evidence', async () => {
  const query = jest.spyOn(rawSqlExecutor, 'query').mockResolvedValue([
    { accountId: 'a', latestAt: 20 },
    { accountId: 'b', latestAt: -5 },
    { accountId: 'empty', latestAt: null },
  ]);
  try {
    expect(await findLatestAccountEvidence(asWorkplaceId('A'), ['a', 'b', 'empty'], 100)).toEqual(
      new Map([
        ['a', 20],
        ['b', -5],
      ]),
    );
  } finally {
    query.mockRestore();
  }
});
