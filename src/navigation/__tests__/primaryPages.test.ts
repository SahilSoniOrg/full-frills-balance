import {
  normalizeLegacyPrimaryRoute,
  PRIMARY_GROUP_DEFAULT_ROUTE,
  PRIMARY_PAGES,
  primaryPageFromRouteName,
  primaryPageIndex,
  primaryPagesInGroup,
} from '@/src/navigation/primaryPages';

describe('primaryPages', () => {
  it('orders the canonical primary routes', () => {
    expect(PRIMARY_PAGES.map(page => page.routeName)).toEqual([
      'index',
      'accounts',
      'categories',
      'people',
      'commitments',
      'planned-payments',
      'activity',
    ]);
    expect(primaryPageIndex('planned-payments')).toBe(5);
    expect(primaryPageFromRouteName('commitments')?.group).toBe('commitments');
  });

  it('normalizes legacy Accounts and Plans tab params to leaf routes', () => {
    expect(normalizeLegacyPrimaryRoute('accounts', { tab: 'categories', x: 1 })).toEqual({
      routeName: 'categories',
      params: { x: 1 },
    });
    expect(normalizeLegacyPrimaryRoute('accounts', { tab: 'people' })).toEqual({
      routeName: 'people',
    });
    expect(normalizeLegacyPrimaryRoute('accounts', { tab: 'accounts' })).toEqual({
      routeName: 'accounts',
    });
    expect(normalizeLegacyPrimaryRoute('commitments', { tab: 'planned' })).toEqual({
      routeName: 'planned-payments',
    });
    expect(normalizeLegacyPrimaryRoute('commitments', { tab: 'budgets', y: 2 })).toEqual({
      routeName: 'commitments',
      params: { y: 2 },
    });
    expect(normalizeLegacyPrimaryRoute('activity', { tab: 'ignored' })).toEqual({
      routeName: 'activity',
      params: { tab: 'ignored' },
    });
  });

  it('defines each group’s default route', () => {
    expect(PRIMARY_GROUP_DEFAULT_ROUTE).toEqual({
      dashboard: 'index',
      accounts: 'accounts',
      commitments: 'commitments',
      activity: 'activity',
    });
  });

  it('lists sibling pages in canonical order for each group', () => {
    expect(primaryPagesInGroup('accounts').map(page => page.routeName)).toEqual([
      'accounts',
      'categories',
      'people',
    ]);
    expect(primaryPagesInGroup('commitments').map(page => page.routeName)).toEqual([
      'commitments',
      'planned-payments',
    ]);
    expect(primaryPagesInGroup('dashboard').map(page => page.routeName)).toEqual(['index']);
    expect(primaryPagesInGroup('activity').map(page => page.routeName)).toEqual(['activity']);
  });
});
