import {
  journalLaunchFromSeed,
  journalLaunchIdentity,
  launchEditorOptions,
  launchPersonIntent,
  parseJournalLaunch,
} from '../journalLaunch';
import {
  asAccountId,
  asJournalId,
  asOpenItemId,
  asWorkplaceId,
  type PersonId,
} from '@/src/types/ids';

describe('journalLaunch', () => {
  it('normalizes a blank route into a new Simple expense launch', () => {
    const launch = parseJournalLaunch({});
    expect(launch.kind).toBe('new');
    expect(launch.mode).toBe('basic');
    expect(launch.simpleType).toBe('expense');
    expect(launch.seed).toEqual({});
  });

  it('reuses legacy aliases and tags edit before copy and source', () => {
    const edit = parseJournalLaunch({ journalId: 'journal-1', source: 'widget' });
    expect(edit.kind).toBe('edit');
    expect(edit.seed.journalId).toBe('journal-1');

    const copy = parseJournalLaunch({
      copyJournalId: 'journal-2',
      journalId: 'journal-1',
      sourceId: 'cash',
      source: 'planned-payment',
    });
    expect(copy.kind).toBe('copy');
    expect(copy.seed.copyFromJournalId).toBe('journal-2');
    expect(copy.seed.sourceAccountId).toBe('cash');
    expect(copy.seed.sourceContext).toEqual({ launchSource: 'planned-payment' });
  });

  it('tags source observations ahead of widget and deep-link sources', () => {
    expect(parseJournalLaunch({ smsRecordId: 'inbox-1', source: 'widget' }).kind).toBe(
      'observation',
    );
    expect(parseJournalLaunch({ smsId: 'sms-1' }).kind).toBe('observation');
    expect(parseJournalLaunch({ source: 'email' }).kind).toBe('observation');
    expect(parseJournalLaunch({ source: 'widget' }).kind).toBe('widget');
    expect(parseJournalLaunch({ source: 'planned-payment' }).kind).toBe('deep-link');
  });

  it('tags explicit advanced and batch routes while keeping shape-driven modes', () => {
    const advanced = parseJournalLaunch({ mode: 'advanced' });
    expect(advanced.kind).toBe('advanced');
    expect(advanced.mode).toBe('expert');

    const batch = parseJournalLaunch({ mode: 'bulk' });
    expect(batch.kind).toBe('batch');
    expect(batch.mode).toBe('batch');

    const split = parseJournalLaunch({ mode: 'split' });
    expect(split.kind).toBe('new');
    expect(split.mode).toBe('allocation');
  });

  it('keeps remount identity stable across ordinary draft edits', () => {
    const base = journalLaunchFromSeed({
      amount: '10',
      type: 'expense',
      sourceAccountId: asAccountId('cash'),
      date: '2026-01-01',
    });
    const editedDraft = journalLaunchFromSeed({
      ...base.seed,
      amount: '99',
      type: 'income',
      destinationAccountId: asAccountId('bank'),
      date: '2027-02-02',
    });

    expect(journalLaunchIdentity(editedDraft)).toBe(journalLaunchIdentity(base));
  });

  it('changes remount identity only for launch-scoped facts', () => {
    const base = journalLaunchFromSeed({ journalId: asJournalId('journal-1') });

    expect(journalLaunchIdentity(base, asWorkplaceId('wp-1'))).not.toBe(
      journalLaunchIdentity(base, asWorkplaceId('wp-2')),
    );
    expect(
      journalLaunchIdentity(journalLaunchFromSeed({ copyFromJournalId: asJournalId('journal-2') })),
    ).not.toBe(journalLaunchIdentity(base));
    expect(
      journalLaunchIdentity(
        journalLaunchFromSeed({
          ...base.seed,
          sourceContext: { smsId: 'sms-1' },
        }),
      ),
    ).not.toBe(journalLaunchIdentity(base));
  });

  it('projects the normalized seed into the existing editor option contract', () => {
    const simple = parseJournalLaunch({ mode: 'simple', type: 'income', amount: '42' });
    expect(launchEditorOptions(simple)).toEqual(
      expect.objectContaining({
        initialMode: 'simple',
        initialType: 'income',
        initialAmount: '42',
      }),
    );

    expect(launchEditorOptions(parseJournalLaunch({ mode: 'advanced' })).initialMode).toBe(
      'advanced',
    );
    expect(launchEditorOptions(parseJournalLaunch({ mode: 'bulk' })).initialMode).toBeUndefined();
    expect(launchEditorOptions(parseJournalLaunch({ mode: 'split' })).initialMode).toBeUndefined();

    const observation = parseJournalLaunch({
      smsRecordId: 'inbox-1',
      source: 'widget',
      initialDate: '2026-08-25T12:30:00.000Z',
    });
    expect(launchEditorOptions(observation)).toEqual(
      expect.objectContaining({
        smsRecordId: 'inbox-1',
        launchSource: 'widget',
        initialDate: '2026-08-25T12:30:00.000Z',
      }),
    );
  });

  it('exposes person intent without reinterpreting route fields', () => {
    const launch = journalLaunchFromSeed({
      type: 'transfer',
      personId: 'person-1' as PersonId,
      openItemId: asOpenItemId('item-1'),
      amount: '25',
    });
    expect(launchPersonIntent(launch)).toEqual({
      personId: 'person-1',
      openItemId: 'item-1',
      amount: '25',
    });
  });
});
