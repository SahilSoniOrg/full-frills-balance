import { AppNavigation } from '@/src/navigation/AppNavigation';
import { fireEvent } from '@testing-library/react-native';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { CloudAccountView } from '../CloudAccountView';
import ManageSpacesView from '../ManageSpacesView';
import { useCloudAccountViewModel } from '../../hooks/useCloudAccountViewModel';
import { render } from '@/src/testing/render';
import { Icon } from '@/src/types/domainIcons';
import { asWorkplaceId } from '@/src/types/ids';
import type { AuthUserId, DeviceEnrollmentId } from '@/src/services/sync';
import type { CloudAccountViewModel } from '../../hooks/useCloudAccountViewModel';

jest.mock('../../hooks/useCloudAccountViewModel', () => ({ useCloudAccountViewModel: jest.fn() }));
jest.mock('@/src/contexts/WorkplaceAccessContext', () => ({
  useWorkplaceAccessMap: () => new Map(),
}));

function renderSpaces(vm: CloudAccountViewModel) {
  jest.mocked(useCloudAccountViewModel).mockReturnValue(vm);
  return render(<ManageSpacesView />);
}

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
    authError: null,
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
    confirmationEmail: '',
    resendConfirmation: jest.fn(),
    changeConfirmationEmail: jest.fn(),
    confirmedSignIn: jest.fn(),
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
          cloudAccountUserId: null,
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
  const screen = renderSpaces(vm);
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
  const spaces = renderSpaces(vm);
  expect(spaces.getByText('Personal')).toBeTruthy();
  expect(spaces.getByText(/INR/)).toBeTruthy();

  fireEvent.press(spaces.getByTestId(`cloud-workplace-download-${CLOUD_WP}`));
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
          cloudAccountUserId: null,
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
  const screen = renderSpaces(vm);

  fireEvent.press(screen.getByTestId(`cloud-workplace-publish-${LOCAL_WP}`));
  expect(vm.requestPublishWorkplace).toHaveBeenCalledWith(LOCAL_WP);
});

test('shows unconfigured state cleanly when Supabase is not configured', () => {
  const screen = render(<CloudAccountView vm={makeVm({ configured: false })} />);
  expect(screen.queryByTestId('cloud-auth-submit')).toBeNull();
});

test('shows synced Spaces without per-row sync mode controls', () => {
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
          cloudAccountUserId: null,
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
  const screen = renderSpaces(vm);
  expect(screen.getByText('Synced Books')).toBeTruthy();
  expect(screen.queryByTestId(`cloud-workplace-sync-mode-${CLOUD_WP}`)).toBeNull();
});

test('starts sign-out from the header button and opens the confirmation popup', () => {
  const signedOut = render(<CloudAccountView vm={makeVm()} />);
  expect(signedOut.queryByTestId('cloud-account-sign-out')).toBeNull();

  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  const signOutButton = screen.getByTestId('cloud-account-sign-out');
  expect(signOutButton.props.accessibilityLabel).toBe(CLOUD_ACCOUNT_STRINGS.signOut);
  expect(screen.queryByText(CLOUD_ACCOUNT_STRINGS.signOut)).toBeNull();
  fireEvent.press(signOutButton);
  expect(vm.requestSignOut).toHaveBeenCalledTimes(1);

  const openConfirmation = render(
    <CloudAccountView
      vm={makeVm({
        session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
        signOutSheetOpen: true,
        signOutSummary: {
          syncedWorkplaceCount: 0,
          syncedWorkplaceNames: [],
          localOnlyWorkplaceCount: 1,
          localOnlyWorkplaceNames: ['Personal'],
          pausedWorkplaceCount: 0,
          pausedWorkplaceNames: [],
          pendingEditCount: 0,
          pendingPublishCount: 0,
          conflictCount: 0,
          failedUploadCount: 0,
          syncErrors: [],
          reviewKey: 'review-1',
          accountId: 'owner',
          removalFingerprints: {},
          workplaceReviewKeys: {},
        },
      })}
    />,
  );
  expect(openConfirmation.getByTestId('cloud-sign-out-review')).toBeTruthy();
  expect(openConfirmation.getByText(CLOUD_ACCOUNT_STRINGS.signOutReviewTitle)).toBeTruthy();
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
          cloudAccountUserId: null,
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
  const screen = renderSpaces(vm);

  expect(screen.getByText('Expired Books')).toBeTruthy();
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

test('keeps email confirmation visible and explains the name disclosure', () => {
  const screen = render(
    <CloudAccountView vm={makeVm({ confirmationPending: true, authMode: 'signUp' })} />,
  );
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.confirmationRequired)).toBeTruthy();
  expect(screen.getByTestId('cloud-profile-signup-name')).toBeTruthy();
});

it('offers both creation and file restore from the workplace manager', () => {
  const create = jest.spyOn(AppNavigation, 'toAddWorkplace').mockImplementation(() => {});
  const restore = jest.spyOn(AppNavigation, 'toBackupRestore').mockImplementation(() => {});
  try {
    const view = renderSpaces(makeVm());
    fireEvent.press(view.getByTestId('manage-spaces-create'));
    expect(create).toHaveBeenCalledWith({
      context: 'existing_workplace_entry',
      origin: '/manage-spaces',
    });
    fireEvent.press(view.getByTestId('manage-spaces-restore'));
    expect(restore).toHaveBeenCalledTimes(1);
  } finally {
    create.mockRestore();
    restore.mockRestore();
  }
});

test('offers one path to manage spaces after login and lets users defer it', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    postAuthGuidance: true,
  });
  const navigate = jest.spyOn(AppNavigation, 'toManageSpaces').mockImplementation(() => {});
  try {
    const screen = render(<CloudAccountView vm={vm} />);
    fireEvent.press(screen.getByText(CLOUD_ACCOUNT_STRINGS.postAuthNotNow));
    expect(vm.dismissPostAuthGuidance).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('account-manage-spaces'));
    expect(navigate).toHaveBeenCalledTimes(1);
  } finally {
    navigate.mockRestore();
  }
});

test('keeps the signed-in identity visible and offers retry only for recoverable cloud failures', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    postAuthGuidance: true,
    cloudError: 'internal detail',
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText('owner@example.test')).toBeTruthy();
  expect(screen.queryByText('internal detail')).toBeNull();
  expect(screen.queryByText(CLOUD_ACCOUNT_STRINGS.postAuthNotNow)).toBeNull();
  fireEvent.press(screen.getByText('Try again'));
  expect(vm.retry).toHaveBeenCalled();
  screen.rerender(<CloudAccountView vm={{ ...vm, cloudErrorRevoked: true }} />);
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.installationRevokedError)).toBeTruthy();
  expect(screen.queryByText('Try again')).toBeNull();
});

test('signup presents only the account display name editor', () => {
  const screen = render(<CloudAccountView vm={makeVm({ authMode: 'signUp' })} />);
  fireEvent.press(screen.getByTestId('cloud-auth-email-toggle'));
  expect(screen.getByTestId('cloud-profile-signup-name')).toBeTruthy();
  expect(screen.queryByPlaceholderText('Your Name')).toBeNull();
});

test('a signed-in account without a name has one editor and still shows its email', () => {
  const vm = makeVm({
    session: { user: { id: 'user', email: 'alex@example.test' } } as never,
    remoteName: '',
    profileChoice: true,
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.queryByPlaceholderText('Your Name')).toBeNull();
  expect(screen.getByText('alex@example.test')).toBeTruthy();
  expect(screen.getByTestId('cloud-profile-name')).toBeTruthy();
});
