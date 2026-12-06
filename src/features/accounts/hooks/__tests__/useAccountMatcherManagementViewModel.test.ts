import { useAccountMatcherManagementViewModel } from '@/src/features/accounts/hooks/useAccountMatcherManagementViewModel';
import { asAccountId } from '@/src/types/ids';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BehaviorSubject } from 'rxjs';

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({ workplaceId: '11111111-1111-4111-8111-111111111111' }),
}));
jest.mock('@/src/services/feedback/alerts', () => ({
  toast: { error: jest.fn() },
}));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { patchSettings: jest.fn() },
}));
jest.mock('@/src/services/accounts/accountMatcherEvidenceQueries', () => ({
  loadAccountMatcherPageData: jest.fn().mockResolvedValue({ journalIds: [] }),
  observeAccountMatcherEvidenceChanges: jest.fn(() => ({
    subscribe: () => ({ unsubscribe: jest.fn() }),
  })),
}));
jest.mock('@/src/services/accounts/accountMatcherMatchQueries', () => ({
  evaluateAccountMatcherMatches: jest.fn(() => new Map()),
}));
jest.mock('@/src/services/accounts/accountMatcherDiscoveryQueries', () => ({
  projectAccountMatcherDiscovery: () => {
    const { preferences } = jest.requireMock('@/src/services/preferences') as {
      preferences: { accountMatchers: { list: () => { conditionsKey: string }[] } };
    };
    return {
      proposals: preferences.accountMatchers.list().map(item => item.conditionsKey),
      suppressedProposals: [],
    };
  },
}));
jest.mock('@/src/services/preferences', () => {
  const { BehaviorSubject: Subject } = jest.requireActual('rxjs') as typeof import('rxjs');
  const suppressions$ = new Subject<
    { accountId: string; conditionsKey: string; reason: 'dismissed' }[] | undefined
  >(undefined);
  return {
    suppressions$,
    preferences: {
      workplace: {
        observe: jest.fn(() => suppressions$.asObservable()),
      },
      accountMatchers: {
        list: jest.fn(() => suppressions$.getValue() ?? []),
      },
    },
  };
});

const ACCOUNT_ID = asAccountId('22222222-2222-4222-8222-222222222222');

describe('useAccountMatcherManagementViewModel', () => {
  it('refreshes discovery when account matcher suppressions change', async () => {
    const { suppressions$ } = jest.requireMock('@/src/services/preferences') as {
      suppressions$: BehaviorSubject<
        { accountId: string; conditionsKey: string; reason: 'dismissed' }[] | undefined
      >;
    };
    const { result } = renderHook(() => useAccountMatcherManagementViewModel(ACCOUNT_ID, [], 0));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.proposals).toEqual([]);

    act(() => {
      suppressions$.next([
        { accountId: ACCOUNT_ID, conditionsKey: 'sender:bank', reason: 'dismissed' },
      ]);
    });

    expect(result.current.proposals).toEqual(['sender:bank']);
  });
});
