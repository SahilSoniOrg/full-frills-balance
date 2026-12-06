import { fireEvent } from '@testing-library/react-native';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { CloudAccountView } from '../CloudAccountView';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import type { CloudUserId, DeviceEnrollmentId } from '@/src/services/sync';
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
    uploadEnabled: false,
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
    pendingPublishWorkplaceId: null,
    signOutReview: null,
    signOutBusy: false,
    signOutWarning: null,
    loading: false,
    refreshing: false,
    error: null,
    notice: null,
    retry: jest.fn(),
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    cancelSignOut: jest.fn(),
    openExportBackup: jest.fn(),
    syncBeforeSignOut: jest.fn(),
    confirmSignOut: jest.fn(),
    requestPublishWorkplace: jest.fn(),
    cancelPublishWorkplace: jest.fn(),
    confirmPublishWorkplace: jest.fn(),
    downloadCloudWorkplace: jest.fn(),
    restoreCloudWorkplace: jest.fn(),
    syncWorkplaceNow: jest.fn(),
    openPrivacyPolicy: jest.fn(),
    ...overrides,
  };
}

test('hides the sign-in form while the account snapshot is loading', () => {
  const screen = render(<CloudAccountView vm={makeVm({ loading: true, session: null })} />);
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

test('shows signed-in email and owned workplaces without exposing identifiers', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    enrollment: {
      userId: '11111111-1111-4111-8111-111111111111' as CloudUserId,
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

test('shows concise plaintext disclosure with privacy policy link and keeps upload gated', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    uploadEnabled: false,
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
        cloudDeletionRequestedAt: null,
        cloudDeletionExpiresAt: null,
      },
    ],
    pendingPublishWorkplaceId: LOCAL_WP,
  });
  const screen = render(<CloudAccountView vm={vm} />);

  expect(screen.getByText('Before your first cloud upload')).toBeTruthy();
  expect(screen.getByText(/not encrypted client-side/i)).toBeTruthy();
  expect(screen.getByText(/readable by the service/i)).toBeTruthy();
  expect(screen.getByText(/contact email addresses on Person records/i)).toBeTruthy();
  expect(
    screen.getByText('Cloud upload is currently disabled in this build while rollout is staged.'),
  ).toBeTruthy();

  fireEvent.press(screen.getByText('Read privacy policy'));
  expect(vm.openPrivacyPolicy).toHaveBeenCalledTimes(1);

  fireEvent.press(screen.getByText('Confirm & Publish'));
  expect(vm.confirmPublishWorkplace).not.toHaveBeenCalled();
});

test('shows unconfigured state cleanly when Supabase is not configured', () => {
  const screen = render(<CloudAccountView vm={makeVm({ configured: false })} />);
  expect(screen.getByText('Cloud account is not configured for this build.')).toBeTruthy();
  expect(screen.queryByText('Sign In')).toBeNull();
});

test('shows confirmation notice banner when provided', () => {
  const screen = render(
    <CloudAccountView
      vm={makeVm({ notice: 'Check your email to confirm your account before signing in.' })}
    />,
  );
  expect(
    screen.getByText('Check your email to confirm your account before signing in.'),
  ).toBeTruthy();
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
        cloudDeletionRequestedAt: null,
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

test('shows sign-out Factory Reset review with counts, export, sync-before-sign-out, cancel, and explicit confirmation', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    signOutReview: {
      localOnlyWorkplaceCount: 1,
      localOnlyWorkplaceNames: ['Local Only'],
      syncedWorkplaceCount: 2,
      pendingEditCount: 3,
      conflictCount: 2,
      failedUploadCount: 1,
      pausedWorkplaceCount: 0,
      syncErrors: ['Network timeout'],
    },
    signOutWarning: 'Sync finished with remaining pending edits, conflicts, or upload errors.',
  });
  const screen = render(<CloudAccountView vm={vm} />);

  expect(screen.getByTestId('cloud-sign-out-review')).toBeTruthy();
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.signOutLocalOnlyCount(1))).toBeTruthy();
  expect(screen.getByText('Pending edits: 3')).toBeTruthy();
  expect(screen.getByText('Conflicts: 2')).toBeTruthy();
  expect(screen.getByText('Failed uploads: 1')).toBeTruthy();
  expect(
    screen.getByText('Sync finished with remaining pending edits, conflicts, or upload errors.'),
  ).toBeTruthy();

  fireEvent.press(screen.getByTestId('sign-out-export-backup'));
  expect(vm.openExportBackup).toHaveBeenCalledTimes(1);

  fireEvent.press(screen.getByTestId('sign-out-sync-before'));
  expect(vm.syncBeforeSignOut).toHaveBeenCalledTimes(1);

  fireEvent.press(screen.getByTestId('sign-out-cancel'));
  expect(vm.cancelSignOut).toHaveBeenCalledTimes(1);

  fireEvent.press(screen.getByTestId('sign-out-confirm-reset'));
  expect(vm.confirmSignOut).toHaveBeenCalledTimes(1);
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
        cloudDeletionRequestedAt: null,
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
