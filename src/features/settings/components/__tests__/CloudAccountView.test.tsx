import { fireEvent } from '@testing-library/react-native';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { CloudAccountView } from '../CloudAccountView';
import { render } from '@/src/testing/render';
import { Icon } from '@/src/types/domainIcons';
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
    authMode: 'signIn',
    setAuthMode: jest.fn(),
    email: 'a@example.test',
    setEmail: jest.fn(),
    password: 'password',
    setPassword: jest.fn(),
    showPassword: false,
    toggleShowPassword: jest.fn(),
    emailError: null,
    passwordError: null,
    session: null,
    enrollment: null,
    unifiedWorkplaces: [],
    pendingDeletionWorkplaces: [],
    devices: [],
    cloudError: null,
    cloudErrorRevoked: false,
    devicesError: null,
    retryDevices: jest.fn(),
    userName: 'Alex',
    remoteName: 'Alex',
    profileName: 'Alex',
    setProfileName: jest.fn(),
    profileChoice: false,
    profileUnavailable: false,
    profileBusy: false,
    profileError: null,
    chooseProfileName: jest.fn(),
    confirmationPending: false,
    postAuthGuidance: false,
    dismissPostAuthGuidance: jest.fn(),
    selectPostAuthWorkplace: jest.fn(),
    isLoading: false,
    isAuthSubmitting: false,
    isResettingPassword: false,
    busyRow: null,
    error: null,
    retry: jest.fn(),
    submitAuth: jest.fn(),
    submitOAuth: jest.fn(),
    requestPasswordReset: jest.fn(),
    openPrivacyPolicy: jest.fn(),
    openExportBackup: jest.fn(),
    requestPublishWorkplace: jest.fn(),
    publishTarget: null,
    closePublishSheet: jest.fn(),
    confirmPublishWorkplace: jest.fn(),
    downloadCloudWorkplace: jest.fn(),
    syncWorkplaceNow: jest.fn(),
    restoreCloudWorkplace: jest.fn(),
    revokeDevice: jest.fn(),
    openLocalWorkplace: jest.fn(),
    requestSignOut: jest.fn(),
    signOutSheetOpen: false,
    signOutSummary: null,
    signOutWarning: null,
    isSyncingBeforeSignOut: false,
    isSigningOut: false,
    closeSignOutSheet: jest.fn(),
    syncBeforeSignOut: jest.fn(),
    confirmSignOut: jest.fn(),
    ...overrides,
  };
}

test('hides the sign-in form while the account snapshot is loading', () => {
  const screen = render(<CloudAccountView vm={makeVm({ isLoading: true, session: null })} />);
  expect(screen.queryByTestId('cloud-auth-submit')).toBeNull();
  expect(screen.queryByTestId('cloud-auth-mode-toggle')).toBeNull();
});

test('offers email authentication without exposing workplace actions', () => {
  const vm = makeVm();
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByTestId('cloud-auth-email-toggle'));
  fireEvent.press(screen.getByTestId('cloud-auth-submit'));
  expect(vm.submitAuth).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('cloud-auth-mode-toggle')).toBeTruthy();
  expect(screen.queryByText('Publish')).toBeNull();
  expect(screen.queryByText('Download')).toBeNull();
});

test('disables the publish button while a cloud publish request is in flight', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    busyRow: { id: LOCAL_WP, action: 'publish' },
    unifiedWorkplaces: [
      {
        id: LOCAL_WP,
        localWorkplaceId: LOCAL_WP,
        cloudWorkplaceId: null,
        name: 'Personal',
        icon: Icon.Briefcase,
        defaultCurrencyCode: 'INR',
        isOnThisDevice: true,
        isActive: true,
        isSynced: false,
        localSummary: {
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
          hasPendingPublish: false,
        },
        liveStatus: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByTestId(`cloud-workplace-publish-${LOCAL_WP}`)).toBeDisabled();
});

test('shows signed-in email and owned workplaces without exposing identifiers', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    enrollment: {
      userId: '11111111-1111-4111-8111-111111111111' as AuthUserId,
      deviceId: '22222222-2222-4222-8222-222222222222' as DeviceEnrollmentId,
      installationKey: '33333333-3333-4333-8333-333333333333',
      platform: 'ios',
    },
    unifiedWorkplaces: [
      {
        id: CLOUD_WP,
        localWorkplaceId: null,
        cloudWorkplaceId: CLOUD_WP,
        name: 'Personal',
        icon: Icon.Briefcase,
        defaultCurrencyCode: 'INR',
        isOnThisDevice: false,
        isActive: false,
        isSynced: true,
        localSummary: null,
        liveStatus: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText('owner@example.test')).toBeTruthy();
  expect(screen.queryByText(/11111111-1111-4111-8111-111111111111/)).toBeNull();
  expect(screen.queryByText(/22222222-2222-4222-8222-222222222222/)).toBeNull();
  expect(screen.getByText('Personal')).toBeTruthy();
  expect(screen.getByText(/INR/)).toBeTruthy();

  fireEvent.press(screen.getByTestId(`cloud-workplace-download-${CLOUD_WP}`));
  expect(vm.downloadCloudWorkplace).toHaveBeenCalledWith(CLOUD_WP, 'Personal');
});

test('asks to publish a local workplace from the row', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    unifiedWorkplaces: [
      {
        id: LOCAL_WP,
        localWorkplaceId: LOCAL_WP,
        cloudWorkplaceId: null,
        name: 'Local Ledger',
        icon: Icon.Briefcase,
        defaultCurrencyCode: 'INR',
        isOnThisDevice: true,
        isActive: false,
        isSynced: false,
        localSummary: {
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
          hasPendingPublish: false,
        },
        liveStatus: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);

  fireEvent.press(screen.getByTestId(`cloud-workplace-publish-${LOCAL_WP}`));
  expect(vm.requestPublishWorkplace).toHaveBeenCalledWith(LOCAL_WP);
});

test('shows unconfigured state cleanly when Supabase is not configured', () => {
  const screen = render(<CloudAccountView vm={makeVm({ configured: false })} />);
  expect(screen.getByText('Cloud account is not configured for this build.')).toBeTruthy();
  expect(screen.queryByTestId('cloud-auth-submit')).toBeNull();
});

test('shows last-sync status, error banner, and Retry sync button without per-row sync mode controls', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    unifiedWorkplaces: [
      {
        id: CLOUD_WP,
        localWorkplaceId: CLOUD_WP,
        cloudWorkplaceId: CLOUD_WP,
        name: 'Synced Books',
        icon: Icon.Briefcase,
        defaultCurrencyCode: 'INR',
        isOnThisDevice: true,
        isActive: true,
        isSynced: true,
        localSummary: {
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
          hasPendingPublish: false,
        },
        liveStatus: null,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText(/Last synced/i)).toBeTruthy();
  expect(screen.getByText('Sync error: Network unreachable')).toBeTruthy();
  expect(screen.queryByTestId(`cloud-workplace-sync-mode-${CLOUD_WP}`)).toBeNull();

  fireEvent.press(screen.getByTestId(`cloud-workplace-sync-${CLOUD_WP}`));
  expect(vm.syncWorkplaceNow).toHaveBeenCalledWith(CLOUD_WP);
});

test('starts sign-out from the signed-in account card', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByTestId('cloud-account-sign-out'));
  expect(vm.requestSignOut).toHaveBeenCalledTimes(1);
});

test('shows pending cloud deletions section with Owner restore button and cloud expired notice', () => {
  const restoreCloudWorkplace = jest.fn();
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    restoreCloudWorkplace,
    unifiedWorkplaces: [
      {
        id: LOCAL_WP,
        localWorkplaceId: LOCAL_WP,
        cloudWorkplaceId: null,
        name: 'Expired Books',
        icon: Icon.Briefcase,
        defaultCurrencyCode: 'INR',
        isOnThisDevice: true,
        isActive: false,
        isSynced: false,
        localSummary: {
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
          hasPendingPublish: false,
        },
        liveStatus: null,
      },
    ],
    pendingDeletionWorkplaces: [
      {
        workplaceId: CLOUD_WP,
        name: 'Deleted Cloud Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        updatedAt: 1796295000000,
        lifecycleStatus: 'deletion_pending',
        deletionExpiresAt: 1798892000000,
        canRestore: true,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);

  expect(screen.getByTestId(`cloud-workplace-expired-${LOCAL_WP}`)).toBeTruthy();
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.pendingDeletionsHeader)).toBeTruthy();
  expect(screen.getByText('Deleted Cloud Books')).toBeTruthy();

  fireEvent.press(screen.getByTestId(`cloud-workplace-restore-${CLOUD_WP}`));
  expect(restoreCloudWorkplace).toHaveBeenCalledWith(CLOUD_WP);
});

test('shows both profile names and lets the user choose before overwriting', () => {
  const chooseProfileName = jest.fn();
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    userName: 'Device name',
    remoteName: 'Account name',
    profileChoice: true,
    chooseProfileName,
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.profileInlineDiffers('Account name'))).toBeTruthy();
  fireEvent.press(screen.getByText(CLOUD_ACCOUNT_STRINGS.profileInlineUseAccount('Account name')));
  expect(chooseProfileName).toHaveBeenCalledWith('account');
});

test('device listing failures have a separate retry', () => {
  const retryDevices = jest.fn();
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    devicesError: 'offline',
    retryDevices,
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText(/Could not load connected devices/)).toBeTruthy();
});

test('keeps email confirmation visible and explains the name disclosure', () => {
  const screen = render(
    <CloudAccountView vm={makeVm({ confirmationPending: true, authMode: 'signUp' })} />,
  );
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.confirmationRequired)).toBeTruthy();
  expect(screen.getByTestId('cloud-profile-signup-name')).toBeTruthy();
});

test('shows connected devices without a remove action', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    devices: [
      {
        deviceId: 'another-device',
        deviceName: 'Tablet',
        platform: 'android',
        updatedAt: Date.now(),
        isCurrentDevice: false,
      },
    ] as CloudAccountViewModel['devices'],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText('Tablet')).toBeTruthy();
  expect(screen.queryByTestId('cloud-device-revoke-another-device')).toBeNull();
});
