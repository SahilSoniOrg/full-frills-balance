import { preferences } from '@/src/services/preferences';
import type { AccountId, WorkplaceId } from '@/src/types/ids';

const WORKPLACE_ID = 'matcher-preferences-wp' as WorkplaceId;
const SOURCE_ID = 'matcher-source' as AccountId;
const TARGET_ID = 'matcher-target' as AccountId;

describe('AccountMatcherPreferences', () => {
  beforeEach(() => preferences.workplace.clear(WORKPLACE_ID));
  afterEach(() => preferences.workplace.clear(WORKPLACE_ID));

  it('lists all suppressions or only those for the requested account', () => {
    const suppressions = [
      { accountId: SOURCE_ID, conditionsKey: 'source-key', reason: 'dismissed' as const },
      { accountId: TARGET_ID, conditionsKey: 'target-key', reason: 'forgotten' as const },
    ];
    preferences.workplace.update(WORKPLACE_ID, { accountMatcherSuppressions: suppressions });
    expect(preferences.accountMatchers.list(WORKPLACE_ID)).toEqual(suppressions);
    expect(preferences.accountMatchers.list(WORKPLACE_ID, TARGET_ID)).toEqual([suppressions[1]]);
  });
});
