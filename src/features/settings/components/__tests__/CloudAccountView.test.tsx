import { fireEvent } from '@testing-library/react-native';
import { CloudAccountView } from '../CloudAccountView';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import type { CloudUserId, DeviceEnrollmentId } from '@/src/services/sync';
import type { CloudAccountViewModel } from '../../hooks/useCloudAccountViewModel';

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
    localWorkplaces: [],
    pendingPublishWorkplaceId: null,
    loading: false,
    error: null,
    notice: null,
    retry: jest.fn(),
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    requestPublishWorkplace: jest.fn(),
    cancelPublishWorkplace: jest.fn(),
    confirmPublishWorkplace: jest.fn(),
    downloadCloudWorkplace: jest.fn(),
    syncWorkplaceNow: jest.fn(),
    openPrivacyPolicy: jest.fn(),
    ...overrides,
  };
}

test('offers email authentication without exposing workplace actions', () => {
  const vm = makeVm();
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByText('Sign In'));
  expect(vm.signIn).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Sign Up')).toBeTruthy();
  expect(screen.queryByText('Publish')).toBeNull();
  expect(screen.queryByText('Download')).toBeNull();
});

test('shows signed-in identity, enrolled device, and owned workplaces with explicit download action', () => {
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
  expect(screen.getByText(/11111111-1111-4111-8111-111111111111/)).toBeTruthy();
  expect(screen.getByText(/22222222-2222-4222-8222-222222222222/)).toBeTruthy();
  expect(screen.getByText('Personal')).toBeTruthy();
  expect(screen.getByText('INR')).toBeTruthy();

  fireEvent.press(screen.getByText('Download'));
  expect(vm.downloadCloudWorkplace).toHaveBeenCalledWith(CLOUD_WP);
});

test('shows plaintext disclosure with privacy policy link and keeps upload gated until PR 9', () => {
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
        lastAcceptedCheckpoint: 0,
        lastSyncedAt: null,
      },
    ],
    pendingPublishWorkplaceId: LOCAL_WP,
  });
  const screen = render(<CloudAccountView vm={vm} />);

  expect(screen.getByText('Before your first cloud upload')).toBeTruthy();
  expect(screen.getByText(/without client-side encryption/i)).toBeTruthy();
  expect(screen.getByText(/contact email addresses on Person records/i)).toBeTruthy();
  expect(
    screen.getByText('Cloud upload is paused for real users until the privacy policy update is complete.'),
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

test('shows Sync now button for synced local workplaces', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    localWorkplaces: [
      {
        workplaceId: CLOUD_WP,
        name: 'Synced Books',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        cloudWorkplaceId: CLOUD_WP,
        lastAcceptedCheckpoint: 3,
        lastSyncedAt: 1796295000000,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByText('Sync now'));
  expect(vm.syncWorkplaceNow).toHaveBeenCalledWith(CLOUD_WP);
});
