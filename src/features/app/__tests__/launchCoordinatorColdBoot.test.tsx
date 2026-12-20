import { Text } from 'react-native';
import { BehaviorSubject } from 'rxjs';
import { Icon } from '@/src/components/core';
import { render, screen, waitFor } from '@/src/testing/render';
import { LaunchCoordinatorProvider, useLaunchCoordinator } from '../LaunchCoordinator';
import { WorkplacePicker } from '../WorkplacePicker';
import { useWorkplaceAccessMap } from '@/src/contexts/WorkplaceAccessContext';
import type { WorkplaceSyncStateRecord } from '@/src/domain/sync/outboxState';
import { asWorkplaceId } from '@/src/types/ids';
import type { PlainWorkplace } from '@/src/types/plainDtos';

jest.mock('@shopify/flash-list', () => ({ FlashList: () => null }));

const mockWorkplaceId = asWorkplaceId('wp-synced');
const mockWorkplace: PlainWorkplace = {
  id: mockWorkplaceId,
  name: 'Synced Space',
  icon: Icon.Briefcase,
  defaultCurrencyCode: 'USD',
};

let mockSyncStates$: BehaviorSubject<WorkplaceSyncStateRecord[]>;
let mockSessionPromise: Promise<{ user: { id: string } } | null>;
const mockGetSession = jest.fn(() => mockSessionPromise);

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
      observeAllWorkplaces: () => rxOf([mockWorkplace]),
      migrateLegacyCurrency: () => Promise.resolve(),
      publishActiveWorkplace: jest.fn(),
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
  actual.preferences.device.setActiveWorkplaceId('wp-synced' as never);
  actual.preferences.device.setDeviceRegistered(true);
  actual.preferences.device.observe = (() =>
    rxOf(undefined)) as typeof actual.preferences.device.observe;
  return actual;
});
jest.mock('@/src/services/sync', () => ({
  observeAllWorkplaceSyncStates: () => mockSyncStates$.asObservable(),
  isSupabaseConfigured: () => true,
}));
jest.mock('@/src/services/sync/supabaseClient', () => ({
  isSupabaseConfigured: () => true,
}));
jest.mock('@/src/services/sync/CloudAuthService', () => ({
  cloudAuthService: {
    getSession: () => mockGetSession(),
    subscribeToAuthStateChange: () => () => {},
    reconcileUnknownWorkplaceOwners: jest.fn(async () => 0),
  },
}));
jest.mock('@/src/services/sync/accountTransitionLock', () => ({
  getAccountTransitionSnapshot: () => ({ generation: 0, pending: false }),
  subscribeAccountTransition: () => () => {},
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  retrySyncStatusObservation: jest.fn(),
}));
jest.mock('@/src/services/export/currentWorkplaceBackupExporter', () => ({
  exportUpdateBackup: jest.fn(),
}));

function Probe() {
  const state = useLaunchCoordinator();
  const access = useWorkplaceAccessMap();
  return (
    <>
      <Text testID="launch-kind">{state.kind}</Text>
      <Text testID="access-state">{access.get(mockWorkplaceId) ?? 'none'}</Text>
    </>
  );
}

describe('LaunchCoordinator cold boot with sync enabled', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSyncStates$ = new BehaviorSubject<WorkplaceSyncStateRecord[]>([
      {
        workplaceId: mockWorkplaceId,
        cloudWorkplaceId: 'cloud-wp-1',
        cloudAccountUserId: 'user-a',
        syncMode: 'automatic',
        lastAcceptedCheckpoint: 1,
        lastSyncedAt: 1000,
        lastSyncError: null,
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
        hasPendingPublish: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
  });

  it('opens the active synced workplace immediately while cloud session check is pending or fails', async () => {
    let rejectSession!: (error: Error) => void;
    mockSessionPromise = new Promise((_, reject) => {
      rejectSession = reject;
    });

    render(
      <LaunchCoordinatorProvider>
        <Probe />
      </LaunchCoordinatorProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('launch-kind').props.children).toBe('open'));
    expect(screen.getByTestId('access-state').props.children).toBe('checking');

    rejectSession(new Error('offline'));
    await waitFor(() =>
      expect(screen.getByTestId('access-state').props.children).toBe('account_error'),
    );
    expect(screen.getByTestId('launch-kind').props.children).toBe('open');
  });

  it('keeps the active workplace open even when cloud session mismatches or is owner_unknown', async () => {
    mockSessionPromise = Promise.resolve({ user: { id: 'user-b' } });

    render(
      <LaunchCoordinatorProvider>
        <Probe />
      </LaunchCoordinatorProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('access-state').props.children).toBe('account_mismatch'),
    );
    expect(screen.getByTestId('launch-kind').props.children).toBe('open');
  });

  it('allows opening a local workplace from WorkplacePicker even while cloud access is unavailable', () => {
    const onSelect = jest.fn();
    render(
      <WorkplacePicker
        workplaces={[mockWorkplace]}
        access={new Map([[mockWorkplaceId, 'account_error']])}
        transitionError={null}
        onSelect={onSelect}
        onCreate={jest.fn()}
        onImport={jest.fn()}
        isTransitioning={false}
      />,
    );

    const row = screen.getByTestId(`workplace-picker-option-${mockWorkplaceId}`);
    expect(row.props.accessibilityState?.disabled).not.toBe(true);
  });
});
