import { fireEvent, waitFor } from '@testing-library/react-native';
import { render } from '@/src/testing/render';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { cloudAuthService } from '@/src/services/sync';
import { DeviceSettingsView } from '../DeviceSettingsView';
import { PersonalizationSettingsView } from '../PersonalizationSettingsView';
import type { CloudAccountViewModel } from '../../hooks/useCloudAccountViewModel';

jest.mock('@/src/services/sync', () => ({
  ...jest.requireActual('@/src/services/sync'),
  isSupabaseConfigured: () => true,
  cloudAuthService: {
    getSession: jest.fn(),
    listEnrolledDevices: jest.fn(),
    subscribeToAuthStateChange: jest.fn(() => jest.fn()),
  },
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toDeviceSettings: jest.fn() },
}));

const profile = {
  draftName: 'Alex',
  setDraftName: jest.fn(),
  commitName: jest.fn(),
  onOpenPrivacyNotice: jest.fn(),
};
const cloud = {
  configured: true,
  isLoading: false,
  publishTarget: null,
  signOutSheetOpen: false,
  session: null,
  email: '',
  password: '',
  authMode: 'signIn',
  setAuthMode: jest.fn(),
  setEmail: jest.fn(),
  setPassword: jest.fn(),
  setProfileName: jest.fn(),
  toggleShowPassword: jest.fn(),
  submitAuth: jest.fn(),
  submitOAuth: jest.fn(),
  requestPasswordReset: jest.fn(),
  requestSignOut: jest.fn(),
  closePublishSheet: jest.fn(),
  closeSignOutSheet: jest.fn(),
} as unknown as CloudAccountViewModel;

test('profile offers sign-in and opens the devices screen', () => {
  const screen = render(<PersonalizationSettingsView vm={profile} cloudVm={cloud} />);
  expect(screen.getByTestId('cloud-auth-email-toggle')).toBeTruthy();
  fireEvent.press(screen.getByTestId('profile-devices-sessions'));
  expect(AppNavigation.toDeviceSettings).toHaveBeenCalled();
});

test('signed-in profile shows Save only while editing and offers device fallback after a failure', () => {
  const signedInCloud = {
    ...cloud,
    session: { user: { id: 'owner', email: 'owner@example.test' } },
  } as unknown as CloudAccountViewModel;

  const clean = render(
    <PersonalizationSettingsView vm={{ ...profile, isDirty: false }} cloudVm={signedInCloud} />,
  );
  expect(clean.queryByTestId('profile-name-save')).toBeNull();
  expect(clean.queryByTestId('profile-name-save-device')).toBeNull();

  const commitDirty = jest.fn();
  const dirty = render(
    <PersonalizationSettingsView
      vm={{ ...profile, draftName: 'Alex 2', isDirty: true, commitName: commitDirty }}
      cloudVm={signedInCloud}
    />,
  );
  fireEvent.press(dirty.getByTestId('profile-name-save'));
  expect(commitDirty).toHaveBeenCalledWith('account');
  expect(dirty.queryByTestId('profile-name-save-device')).toBeNull();

  const commitFallback = jest.fn();
  const failed = render(
    <PersonalizationSettingsView
      vm={{
        ...profile,
        draftName: 'Alex 2',
        isDirty: true,
        canSaveLocalFallback: true,
        profileError: 'offline',
        commitName: commitFallback,
      }}
      cloudVm={signedInCloud}
    />,
  );
  fireEvent.press(failed.getByTestId('profile-name-save-device'));
  expect(commitFallback).toHaveBeenCalledWith('device');
});

test('signed-out profile shows Local profile rather than stale connected status', () => {
  const screen = render(
    <PersonalizationSettingsView
      vm={{ ...profile, profileStatus: 'Connected profile · stale@example.test' }}
      cloudVm={cloud}
    />,
  );
  expect(screen.getByText('Local profile on this device')).toBeTruthy();
  expect(screen.queryByText(/stale@example\.test/)).toBeNull();
});

test('devices screen describes registrations without claiming remote sign-out', async () => {
  jest.mocked(cloudAuthService.getSession).mockResolvedValue({ user: { id: 'owner' } } as never);
  jest.mocked(cloudAuthService.listEnrolledDevices).mockResolvedValue([
    {
      deviceId: 'tablet',
      deviceName: 'Tablet',
      platform: 'android',
      updatedAt: Date.now(),
      isCurrentDevice: false,
    },
  ] as never);
  const screen = render(<DeviceSettingsView />);
  await waitFor(() => expect(screen.getByText('Tablet')).toBeTruthy());
  expect(screen.queryByText('Remove')).toBeNull();
  expect(screen.getByText(/does not sign the device out or erase its data/)).toBeTruthy();
});

test('device listing can be retried after a failure', async () => {
  jest.mocked(cloudAuthService.getSession).mockResolvedValue({ user: { id: 'owner' } } as never);
  jest
    .mocked(cloudAuthService.listEnrolledDevices)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([]);
  const screen = render(<DeviceSettingsView />);
  await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  fireEvent.press(screen.getByText('Retry'));
  await waitFor(() => expect(cloudAuthService.listEnrolledDevices).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('Retry')).toBeNull());
});
