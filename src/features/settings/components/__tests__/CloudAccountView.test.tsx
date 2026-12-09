import { fireEvent } from '@testing-library/react-native';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { CloudAccountView } from '../CloudAccountView';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import type { AuthUserId, DeviceEnrollmentId } from '@/src/services/sync';
import type { CloudAccountViewModel } from '../../hooks/useCloudAccountViewModel';

jest.mock('@/src/hooks/reduced-motion-animation', () => ({
  animateValue: ({
    value,
    toValue,
  }: {
    value: { setValue: (v: number) => void };
    toValue: number;
  }) => value.setValue(toValue),
}));

const CLOUD_WP = asWorkplaceId('44444444-4444-4444-8444-444444444444');
const LOCAL_WP = asWorkplaceId('55555555-5555-4555-8555-555555555555');

function makeVm(overrides: Partial<CloudAccountViewModel> = {}): CloudAccountViewModel {
  return {
    configured: true,
    privacyPolicyUrl: 'https://fullfrills.sahilsoni.in/privacy.html',
    email: 'a@example.test',
    password: 'password',
    setEmail: jest.fn(),
    setPassword: jest.fn(),
    session: null,
    enrollment: null,
    workplaces: [],
    pendingDeletionWorkplaces: [],
    localWorkplaces: [],
    busyReason: null,
    error: null,
    retry: jest.fn(),
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    openExportBackup: jest.fn(),
    requestPublishWorkplace: jest.fn(),
    downloadCloudWorkplace: jest.fn(),
    restoreCloudWorkplace: jest.fn(),
    syncWorkplaceNow: jest.fn(),
    openPrivacyPolicy: jest.fn(),
    ...overrides,
  };
}

test('hides the sign-in form while the account snapshot is loading', () => {
  const screen = render(<CloudAccountView vm={makeVm({ busyReason: 'load', session: null })} />);
  expect(screen.queryByText('Sign In')).toBeNull();
  expect(screen.queryByText('Sign Up')).toBeNull();
});

test('offers email authentication without exposing workplace actions', () => {
  const vm = makeVm();
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByText('Sign In'));
  expect(vm.signIn).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Sign Up')).toBeTruthy();
  expect(screen.queryByText('Publish')).toBeNull();
  expect(screen.queryByText('Download')).toBeNull();
});

test('shows Publishing while the cloud publish request is in flight', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    busyReason: 'publish',
    localWorkplaces: [
      {
        workplaceId: LOCAL_WP,
        name: 'Personal',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        cloudWorkplaceId: null,
        syncMode: 'off',
        lastAcceptedCheckpoint: 0,
        lastSyncedAt: null,
        lastSyncError: null,
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByRole('button', { name: CLOUD_ACCOUNT_STRINGS.publishing })).toBeDisabled();
});

test('shows signed-in email and owned workplaces without exposing identifiers', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    enrollment: {
      userId: '11111111-1111-4111-8111-111111111111' as AuthUserId,
      deviceId: '22222222-2222-4222-8222-222222222222' as DeviceEnrollmentId,
      installationKey: '33333333-3333-4333-8333-333333333333',
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    },
    workplaces: [
      {
        workplaceId: CLOUD_WP,
        name: 'Personal',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        updatedAt: 1796295000000,
        currentCheckpoint: 1,
        publishedAt: 1796295000000,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText('owner@example.test')).toBeTruthy();
  expect(screen.queryByText(/11111111-1111-4111-8111-111111111111/)).toBeNull();
  expect(screen.queryByText(/22222222-2222-4222-8222-222222222222/)).toBeNull();
  expect(screen.getByText('Personal')).toBeTruthy();
  expect(screen.getByText('INR')).toBeTruthy();

  fireEvent.press(screen.getByText('Download'));
  expect(vm.downloadCloudWorkplace).toHaveBeenCalledWith(CLOUD_WP);
});

test('asks to publish a local workplace from the row', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    localWorkplaces: [
      {
        workplaceId: LOCAL_WP,
        name: 'Local Ledger',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        cloudWorkplaceId: null,
        syncMode: 'off',
        lastAcceptedCheckpoint: 0,
        lastSyncedAt: null,
        lastSyncError: null,
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);

  fireEvent.press(screen.getByText('Publish'));
  expect(vm.requestPublishWorkplace).toHaveBeenCalledWith(LOCAL_WP);
});

test('shows unconfigured state cleanly when Supabase is not configured', () => {
  const screen = render(<CloudAccountView vm={makeVm({ configured: false })} />);
  expect(screen.getByText('Cloud account is not configured for this build.')).toBeTruthy();
  expect(screen.queryByText('Sign In')).toBeNull();
});

test('shows last-sync status, error banner, and Retry sync button without per-row sync mode controls', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    localWorkplaces: [
      {
        workplaceId: CLOUD_WP,
        name: 'Synced Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        cloudWorkplaceId: CLOUD_WP,
        syncMode: 'automatic',
        lastAcceptedCheckpoint: 3,
        lastSyncedAt: 1796295000000,
        lastSyncError: 'Network unreachable',
        syncPausedReason: null,
        cloudDeletionExpiresAt: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText(/Last synced/i)).toBeTruthy();
  expect(screen.getByText('Sync error: Network unreachable')).toBeTruthy();
  expect(screen.queryByTestId(`cloud-workplace-sync-mode-${CLOUD_WP}`)).toBeNull();

  fireEvent.press(screen.getByText('Retry sync'));
  expect(vm.syncWorkplaceNow).toHaveBeenCalledWith(CLOUD_WP);
});

test('starts sign-out from the signed-in account card', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByText(CLOUD_ACCOUNT_STRINGS.signOut));
  expect(vm.signOut).toHaveBeenCalledTimes(1);
});

test('shows pending cloud deletions section with Owner restore button and cloud expired notice', () => {
  const restoreCloudWorkplace = jest.fn();
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    restoreCloudWorkplace,
    localWorkplaces: [
      {
        workplaceId: LOCAL_WP,
        name: 'Expired Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        cloudWorkplaceId: null,
        syncMode: 'off',
        lastAcceptedCheckpoint: 3,
        lastSyncedAt: 1796295000000,
        lastSyncError: null,
        syncPausedReason: 'cloud_expired',
        cloudDeletionExpiresAt: 1796295000000,
      },
    ],
    pendingDeletionWorkplaces: [
      {
        workplaceId: CLOUD_WP,
        name: 'Deleted Cloud Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        updatedAt: 1796295000000,
        currentCheckpoint: 4,
        publishedAt: 1796200000000,
        lifecycleStatus: 'deletion_pending',
        deletionRequestedAt: 1796300000000,
        deletionExpiresAt: 1798892000000,
        canRestore: true,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);

  expect(screen.getByTestId(`cloud-workplace-expired-${LOCAL_WP}`)).toBeTruthy();
  expect(screen.getByText('Pending cloud deletions')).toBeTruthy();
  expect(screen.getByText('Deleted Cloud Books')).toBeTruthy();

  fireEvent.press(screen.getByTestId(`cloud-workplace-restore-${CLOUD_WP}`));
  expect(restoreCloudWorkplace).toHaveBeenCalledWith(CLOUD_WP);
});
