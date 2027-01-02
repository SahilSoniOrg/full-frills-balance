import { useEffect } from 'react';
import { Text } from 'react-native';
import { BehaviorSubject } from 'rxjs';
import { act, render, waitFor } from '@/src/testing/render';
import { Icon } from '@/src/components/core';
import { asWorkplaceId, type WorkplaceId } from '@/src/types/ids';
import type { PlainWorkplace } from '@/src/types/plainDtos';
import { LaunchCoordinatorContent, LaunchCoordinatorProvider } from '../LaunchCoordinator';

const WP_A = asWorkplaceId('wp-a');
const WP_B = asWorkplaceId('wp-b');

const mockWorkplaces: PlainWorkplace[] = [
  { id: WP_A, name: 'Space A', icon: Icon.Briefcase, defaultCurrencyCode: 'USD' },
  { id: WP_B, name: 'Space B', icon: Icon.Briefcase, defaultCurrencyCode: 'EUR' },
];

let mockActiveWorkplaceId$: BehaviorSubject<WorkplaceId | undefined>;

jest.mock('@shopify/flash-list', () => ({ FlashList: () => null }));
jest.mock('expo-router', () => ({
  Redirect: () => null,
  useLocalSearchParams: () => ({}),
  usePathname: () => '/',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useNavigationContainerRef: () => ({ getRootState: () => undefined, dispatch: jest.fn() }),
}));
jest.mock('@/src/contexts/app-shell/AppReadyProvider', () => ({
  ...jest.requireActual('@/src/contexts/app-shell/AppReadyProvider'),
  useAppReady: () => ({ isInitialized: true }),
}));
jest.mock('@/src/contexts/app-shell/AppRestartProvider', () => ({
  ...jest.requireActual('@/src/contexts/app-shell/AppRestartProvider'),
  useAppRestart: () => ({ isResetInProgress: false, isRestartRequired: false }),
}));
jest.mock('@/src/services/WorkplaceService', () => {
  const { of: rxOf } = jest.requireActual<typeof import('rxjs')>('rxjs');
  return {
    workplaceService: {
      observeAllWorkplaces: () => rxOf(mockWorkplaces),
      observeWorkplace: (id: WorkplaceId) =>
        rxOf(mockWorkplaces.find(workplace => workplace.id === id) ?? mockWorkplaces[0]),
      findPlainWorkplace: async (id: WorkplaceId) =>
        mockWorkplaces.find(workplace => workplace.id === id) ?? null,
      migrateLegacyCurrency: () => Promise.resolve(),
      publishActiveWorkplace: jest.fn(),
      switchWorkplace: jest.fn(),
      deleteWorkplace: jest.fn(),
    },
  };
});
jest.mock('@/src/services/preferences', () => {
  const actual = jest.requireActual<typeof import('@/src/services/preferences')>(
    '@/src/services/preferences',
  );
  const { of: rxOf } = jest.requireActual<typeof import('rxjs')>('rxjs');
  actual.preferences.rawDeviceBagPresentAtStartup = false;
  actual.preferences.setUserName('Alex');
  actual.preferences.device.setDeviceRegistered(true);
  actual.preferences.device.observe = ((key: string) => {
    if (key === 'activeWorkplaceId') return mockActiveWorkplaceId$.asObservable();
    if (key === 'deviceRegistered') return rxOf(true);
    return rxOf(undefined);
  }) as typeof actual.preferences.device.observe;
  return actual;
});
jest.mock('@/src/services/sync', () => {
  const { of: rxOf } = jest.requireActual<typeof import('rxjs')>('rxjs');
  return {
    observeAllWorkplaceSyncStates: () => rxOf([]),
    isSupabaseConfigured: () => false,
  };
});
jest.mock('@/src/services/sync/supabaseClient', () => ({
  isSupabaseConfigured: () => false,
}));
jest.mock('@/src/services/legal/privacyPolicyAcceptance', () => ({
  hasAcknowledgedCurrentPrivacyPolicy: () => true,
  subscribeToPrivacyPolicyAcknowledgement: () => () => {},
}));
jest.mock('../hooks/useWidgetWorkplaceIntent', () => ({
  useWidgetWorkplaceIntent: () => ({ isWidgetWorkplaceSwitchPending: false }),
}));
jest.mock('@/src/services/SharingService', () => ({
  sharingRuntime: { beginWorkplaceTransition: () => () => {} },
}));

describe('LaunchCoordinatorContent sessionChildren lifecycle', () => {
  beforeEach(() => {
    const { preferences } = jest.requireMock<typeof import('@/src/services/preferences')>(
      '@/src/services/preferences',
    );
    preferences.device.setActiveWorkplaceId(WP_A);
    mockActiveWorkplaceId$ = new BehaviorSubject<WorkplaceId | undefined>(WP_A);
  });

  it('keeps sessionChildren mounted across workplace switches and unmounts them when leaving open state', async () => {
    const { preferences } = jest.requireMock<typeof import('@/src/services/preferences')>(
      '@/src/services/preferences',
    );

    const sessionMount = jest.fn();
    const sessionUnmount = jest.fn();
    const childMount = jest.fn();
    const childUnmount = jest.fn();

    function SessionProbe() {
      useEffect(() => {
        sessionMount();
        return sessionUnmount;
      }, []);
      return <Text testID="session-probe">session</Text>;
    }

    function ChildProbe() {
      useEffect(() => {
        childMount();
        return childUnmount;
      }, []);
      return <Text testID="child-probe">child</Text>;
    }

    render(
      <LaunchCoordinatorProvider>
        <LaunchCoordinatorContent sessionChildren={<SessionProbe />}>
          <ChildProbe />
        </LaunchCoordinatorContent>
      </LaunchCoordinatorProvider>,
    );

    await waitFor(() => expect(sessionMount).toHaveBeenCalledTimes(1));
    expect(childMount).toHaveBeenCalledTimes(1);
    expect(sessionUnmount).not.toHaveBeenCalled();

    // Switch active workplace A -> B: keyed WorkplaceProvider remounts children,
    // while sessionChildren stays mounted for the whole open session.
    act(() => {
      preferences.device.setActiveWorkplaceId(WP_B);
      mockActiveWorkplaceId$.next(WP_B);
    });

    await waitFor(() => expect(childMount).toHaveBeenCalledTimes(2));
    expect(childUnmount).toHaveBeenCalledTimes(1);
    expect(sessionMount).toHaveBeenCalledTimes(1);
    expect(sessionUnmount).not.toHaveBeenCalled();

    // Leave open session (e.g. return to workplace picker): sessionChildren unmounts.
    act(() => {
      preferences.device.setActiveWorkplaceId(undefined);
      mockActiveWorkplaceId$.next(undefined);
    });

    await waitFor(() => expect(sessionUnmount).toHaveBeenCalledTimes(1));
    expect(childUnmount).toHaveBeenCalledTimes(2);
  });
});
