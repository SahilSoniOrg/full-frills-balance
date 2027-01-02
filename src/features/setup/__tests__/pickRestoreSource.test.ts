import { Icon } from '@/src/types/domainIcons';
import { asWorkplaceId } from '@/src/types/ids';
import { currencyReadService } from '@/src/services/currency-read-service';
import type { PreparedRestore } from '@/src/services/import/restore';
import type { JournalBalanceEvaluation } from '@/src/domain/accounting/journalBalanceEvaluator';
import {
  forgetAllPreparedRestores,
  getPreparedRestoreJournalIssues,
  rememberPreparedRestore,
  selectPreparedRestoreSources,
} from '../pickRestoreSource';
import {
  sameRestoreSources,
  type RestoreSetupDraft,
  type RestoreSourceOutput,
} from '../setupTypes';

function source(name: string, index: number): RestoreSourceOutput {
  return {
    source: {
      uri: 'file:///backup.json',
      name: 'backup.json',
      fingerprint: `fingerprint-${index}`,
      workplaceIndex: index,
    },
    facts: { workplace: { name, icon: Icon.Briefcase, defaultCurrencyCode: 'USD' } },
    stats: { accounts: index + 1, journals: 0, transactions: 0, skippedTransactions: 0 },
    warnings: [],
    ...(index === 0 ? {} : { operationId: asWorkplaceId(`operation-${index}`) }),
  };
}

const sources = [source('Personal', 0), source('Work', 1), source('Side project', 2)];

describe('selectPreparedRestoreSources', () => {
  it('keeps any selected subset in source order', () => {
    const selected = selectPreparedRestoreSources(sources, [2, 0]);

    expect(selected?.map(item => item.facts.workplace.name)).toEqual(['Personal', 'Side project']);
  });

  it('promotes a selected secondary workplace when the original primary is discarded', () => {
    const selected = selectPreparedRestoreSources(sources, [1]);

    expect(selected?.map(item => item.facts.workplace.name)).toEqual(['Work']);
  });

  it('returns no publication plan when every workplace is discarded', () => {
    expect(selectPreparedRestoreSources(sources, [])).toBeUndefined();
  });
});

describe('sameRestoreSources', () => {
  it('treats URI-only changes as the same publication plan', () => {
    expect(
      sameRestoreSources(sources, [
        { ...sources[0], source: { ...sources[0].source, uri: 'file:///other.json' } },
        sources[1],
        sources[2],
      ]),
    ).toBe(true);
  });

  it('treats a different selected set as a new publication plan', () => {
    expect(sameRestoreSources(sources, [sources[0], sources[2]])).toBe(false);
  });
});

it('groups active lines in issue order and resolves shared currencies once per review', async () => {
  const wp = asWorkplaceId('review');
  const draft = {
    restore: { sources: [{ ...sources[0], operationId: wp }] },
  } as unknown as RestoreSetupDraft;
  const prepared = {
    canonicalData: {
      accounts: [{ id: 'cash', name: 'Cash', currencyCode: 'JPY' }],
      currencies: [{ code: 'JPY', precision: 0 }],
      journals: ['a', 'b'].map(id => ({ id, currencyCode: 'USD' })),
      transactions: ['a', 'b', 'a', 'b'].map((journalId, i) => ({
        journalId,
        id: String(i),
        accountId: 'cash',
        transactionType: 'debit',
        deletedAt: i === 1 ? 1 : undefined,
      })),
    },
  } as unknown as PreparedRestore;
  const precision = jest.spyOn(currencyReadService, 'getPrecision').mockResolvedValue(2);
  try {
    rememberPreparedRestore(prepared, wp);
    const issues = ['b', 'missing', 'a'].map(journalId => ({
      journalId,
      details: journalId,
      evaluation: {} as JournalBalanceEvaluation,
    }));
    const views = await getPreparedRestoreJournalIssues(draft, wp, issues);
    expect(views.map(view => view.lines.map(line => line.transaction.id))).toEqual([
      ['3'],
      ['0', '2'],
    ]);
    expect(views[0].precisionByCurrency.get('JPY')).toBe(0);
    expect(precision).toHaveBeenCalledTimes(1);
    expect(precision).toHaveBeenCalledWith('USD');
  } finally {
    precision.mockRestore();
    forgetAllPreparedRestores();
  }
});
