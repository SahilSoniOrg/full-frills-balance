import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SetupCloudRestoreSection } from '../SetupCloudRestoreSection';
import { recoverySetupCopy } from '@/src/constants/copy/domains/recoverySetup';
import { SyncError } from '@/src/domain/sync/wire';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { preferences } from '@/src/services/preferences';
import {
  cloudAuthService,
  listLocalWorkplacesWithSyncState,
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
} from '@/src/services/sync';
import { finishDeviceSetup } from '../setupFinishers';
import type { ReactNode } from 'react';

jest.mock('@/src/components/core', () => {
  const { Text, TouchableOpacity, View } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    AppText: ({ children }: { children: ReactNode }) => <Text>{children}</Text>,
    AppButton: ({
      children,
      onPress,
      testID,
    }: {
      children: ReactNode;
      onPress: () => void;
      testID?: string;
    }) => (
      <TouchableOpacity onPress={onPress} testID={testID}>
        <Text>{children}</Text>
      </TouchableOpacity>
    ),
    ListGroup: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    ListRow: ({
      title,
      onPress,
      testID,
    }: {
      title: string;
      onPress: () => void;
      testID?: string;
    }) => (
      <TouchableOpacity onPress={onPress} testID={testID}>
        <Text>{title}</Text>
      </TouchableOpacity>
    ),
    LoadingView: ({ text }: { text?: string }) => <Text>{text ?? 'Loading'}</Text>,
    ErrorStateView: ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
      <View>
        <Text>{message}</Text>
        {onRetry && (
          <TouchableOpacity onPress={onRetry}>
            <Text>Try again</Text>
          </TouchableOpacity>
        )}
      </View>
    ),
  };
});
jest.mock('@/src/design-system', () => ({
  Stack: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/src/components/settings/CloudAuthCard', () => ({
  CloudAuthCard: ({
    title,
    email,
    setEmail,
    requestPasswordReset,
    emailError,
    passwordError,
    setPassword,
    submitAuth,
  }: {
    title: string;
    email: string;
    setEmail: (value: string) => void;
    emailError: string | null;
    passwordError: string | null;
    setPassword: (value: string) => void;
    submitAuth: () => void;
    requestPasswordReset: () => void;
  }) => {
    const { Text, TextInput, TouchableOpacity, View } =
      jest.requireActual<typeof import('react-native')>('react-native');
    return (
      <View>
        <Text>{title}</Text>
        <TextInput testID="setup-auth-email" value={email} onChangeText={setEmail} />
        <Text>{emailError}</Text>
        <Text>{passwordError}</Text>
        <TextInput testID="setup-password" onChangeText={setPassword} />
        <TouchableOpacity testID="setup-submit" onPress={submitAuth}>
          <Text>Submit</Text>
        </TouchableOpacity>
        <TouchableOpacity testID="setup-reset" onPress={requestPasswordReset}>
          <Text>Reset</Text>
        </TouchableOpacity>
      </View>
    );
  },
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: {
    finishSetupToDashboard: jest.fn(),
    toDashboard: jest.fn(),
    toCloudAccount: jest.fn(),
  },
}));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { publishActiveWorkplace: jest.fn() },
}));
jest.mock('@/src/services/preferences', () => ({
  preferences: { userName: '', setUserName: jest.fn(), device: { deviceRegistered: false } },
}));
jest.mock('../SetupDraftStore', () => ({ clearSetupDraft: jest.fn() }));
jest.mock('../setupFinishers', () => ({ finishDeviceSetup: jest.fn() }));
jest.mock('@/src/services/sync', () => ({
  cloudAuthService: {
    getSession: jest.fn(),
    signInWithEmail: jest.fn(),
    requestPasswordReset: jest.fn(),
    getProfileUser: jest.fn(),
    resolveEnrollment: jest.fn(),
    signOutLocal: jest.fn(),
    listCloudWorkplaces: jest.fn(),
  },
  listLocalWorkplacesWithSyncState: jest.fn(),
  workplaceCloudDeletionService: { restoreCloudWorkplace: jest.fn() },
  workplaceSnapshotSyncService: { downloadCloudWorkplace: jest.fn() },
}));
const session = { user: { id: 'user', user_metadata: { display_name: 'Ada' } } };
const space = (id: string) => ({
  workplaceId: id,
  name: id,
  defaultCurrencyCode: 'USD',
  lifecycleStatus: 'active',
});
const pending = { ...space('recover'), lifecycleStatus: 'deletion_pending', canRestore: true };
const mockSession = jest.mocked(cloudAuthService.getSession);
const mockCloud = jest.mocked(cloudAuthService.listCloudWorkplaces);
beforeEach(() => {
  jest.clearAllMocks();
  (preferences.device as { deviceRegistered: boolean }).deviceRegistered = false;
  mockSession.mockResolvedValue(session as never);
  jest.mocked(cloudAuthService.getProfileUser).mockResolvedValue(session.user as never);
  jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({ userId: 'user' } as never);
  jest.mocked(listLocalWorkplacesWithSyncState).mockResolvedValue([]);
  jest
    .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
    .mockResolvedValue({ workplaceId: 'downloaded' } as never);
});
it('shows cloud authentication when signed out', async () => {
  mockSession.mockResolvedValueOnce(null);
  render(<SetupCloudRestoreSection />);
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle)).toBeTruthy();
});
it('requires selection of the only cloud space before completing setup', async () => {
  mockCloud.mockResolvedValue({ workplaces: [space('one')] } as never);
  render(<SetupCloudRestoreSection />);
  const option = await screen.findByTestId('setup-cloud-space-one');
  expect(workplaceSnapshotSyncService.downloadCloudWorkplace).not.toHaveBeenCalled();
  fireEvent.press(option);
  await waitFor(() => expect(AppNavigation.finishSetupToDashboard).toHaveBeenCalled());
  expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith('one', {
    activate: true,
    expectedAccountId: 'user',
  });
  expect(finishDeviceSetup).toHaveBeenCalledWith({
    displayName: { value: 'Ada', source: 'user_entered' },
  });
});
it('lets the user choose among several cloud spaces', async () => {
  mockCloud.mockResolvedValue({ workplaces: [space('one'), space('two')] } as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-space-two'));
  await waitFor(() => expect(AppNavigation.finishSetupToDashboard).toHaveBeenCalled());
  expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith('two', {
    activate: true,
    expectedAccountId: 'user',
  });
});
it('restores a pending deletion for the reviewed account', async () => {
  mockCloud.mockResolvedValue({ workplaces: [pending] } as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-restore-recover'));
  await waitFor(() =>
    expect(workplaceCloudDeletionService.restoreCloudWorkplace).toHaveBeenCalledWith('recover', {
      expectedAccountId: 'user',
    }),
  );
});

it('offers cloud-only spaces when a local space already exists', async () => {
  (preferences.device as { deviceRegistered: boolean }).deviceRegistered = true;
  jest
    .mocked(listLocalWorkplacesWithSyncState)
    .mockResolvedValue([{ cloudWorkplaceId: 'one' }] as never);
  mockCloud.mockResolvedValue({ workplaces: [space('one'), space('two')] } as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-space-two'));
  expect(screen.queryByTestId('setup-cloud-space-one')).toBeNull();
  await waitFor(() => expect(AppNavigation.toDashboard).toHaveBeenCalled());
  expect(finishDeviceSetup).not.toHaveBeenCalled();
});

it('rejects a selection when the account changes after the list was reviewed', async () => {
  mockCloud.mockResolvedValue({ workplaces: [space('one')] } as never);
  render(<SetupCloudRestoreSection />);
  const option = await screen.findByTestId('setup-cloud-space-one');
  mockSession.mockResolvedValue({ user: { id: 'another' } } as never);
  fireEvent.press(option);
  expect(
    await screen.findByText('The cloud account changed. Refresh the Space list and try again.'),
  ).toBeTruthy();
  expect(workplaceSnapshotSyncService.downloadCloudWorkplace).not.toHaveBeenCalled();
});

it('routes account switching to the sign-out review when synced Spaces exist', async () => {
  jest
    .mocked(listLocalWorkplacesWithSyncState)
    .mockResolvedValue([{ cloudWorkplaceId: 'local' }] as never);
  mockCloud.mockResolvedValue({ workplaces: [space('one')] } as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-switch-account'));
  await waitFor(() =>
    expect(AppNavigation.toCloudAccount).toHaveBeenCalledWith({ signOutReview: '1' }),
  );
  expect(cloudAuthService.signOutLocal).not.toHaveBeenCalled();
});

it('signs out locally to switch accounts when no synced Space exists', async () => {
  mockCloud.mockResolvedValue({ workplaces: [] } as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-switch-account'));
  await waitFor(() => expect(cloudAuthService.signOutLocal).toHaveBeenCalled());
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle)).toBeTruthy();
});

test('reset request explains where to open the newest link', async () => {
  mockSession.mockResolvedValueOnce(null);
  jest.mocked(cloudAuthService.requestPasswordReset).mockResolvedValueOnce(undefined);
  render(<SetupCloudRestoreSection />);
  fireEvent.changeText(await screen.findByTestId('setup-auth-email'), 'ada@example.com');
  fireEvent.press(screen.getByTestId('setup-reset'));
  expect(await screen.findByText(recoverySetupCopy().resetSent('ada@example.com'))).toBeTruthy();
});

test('reset request hides provider error details', async () => {
  mockSession.mockResolvedValueOnce(null);
  jest
    .mocked(cloudAuthService.requestPasswordReset)
    .mockRejectedValueOnce(new Error('provider secret'));
  render(<SetupCloudRestoreSection />);
  fireEvent.changeText(await screen.findByTestId('setup-auth-email'), 'ada@example.com');
  fireEvent.press(screen.getByTestId('setup-reset'));
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.error)).toBeTruthy();
  expect(screen.queryByText('provider secret')).toBeNull();
});

it('shows a terminal error without retry when cloud loading is revoked', async () => {
  mockCloud.mockRejectedValueOnce(new SyncError('installation_revoked', 'INSTALLATION_REVOKED'));
  render(<SetupCloudRestoreSection />);
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.installationRevokedError)).toBeTruthy();
  expect(screen.queryByText('Try again')).toBeNull();
  expect(screen.queryByText('INSTALLATION_REVOKED')).toBeNull();
});

it('retries a transient cloud loading error', async () => {
  mockCloud
    .mockRejectedValueOnce(new Error('Network unavailable'))
    .mockResolvedValueOnce({ workplaces: [space('one')] } as never);
  render(<SetupCloudRestoreSection />);
  expect(await screen.findByText('Network unavailable')).toBeTruthy();
  fireEvent.press(screen.getByText('Try again'));
  expect(await screen.findByTestId('setup-cloud-space-one')).toBeTruthy();
});

it('shows safe revocation copy without retry when a selected Space cannot be downloaded', async () => {
  mockCloud.mockResolvedValue({ workplaces: [space('one')] } as never);
  jest
    .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
    .mockRejectedValueOnce(new SyncError('installation_revoked', 'INSTALLATION_REVOKED'));
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-space-one'));
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.installationRevokedError)).toBeTruthy();
  expect(screen.queryByText('INSTALLATION_REVOKED')).toBeNull();
  expect(screen.queryByText('Try again')).toBeNull();
});

it('does not offer retry when restoring a pending Space is revoked', async () => {
  mockCloud.mockResolvedValue({ workplaces: [pending] } as never);
  jest
    .mocked(workplaceCloudDeletionService.restoreCloudWorkplace)
    .mockRejectedValueOnce(new SyncError('installation_revoked', 'INSTALLATION_REVOKED'));
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-restore-recover'));
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.installationRevokedError)).toBeTruthy();
  expect(screen.queryByText('Try again')).toBeNull();
});

it('offers creation without completing device setup when the account has no workplaces', async () => {
  mockCloud.mockResolvedValue({ workplaces: [] } as never);
  const create = jest.fn();
  render(<SetupCloudRestoreSection onCreateWorkplace={create} />);
  fireEvent.press(await screen.findByText(CLOUD_ACCOUNT_STRINGS.postSignInCreateFreshSpace));
  expect(create).toHaveBeenCalledTimes(1);
  expect(finishDeviceSetup).not.toHaveBeenCalled();
  expect(AppNavigation.toCloudAccount).not.toHaveBeenCalled();
  expect(cloudAuthService.signOutLocal).not.toHaveBeenCalled();
});

it('validates both fields before sign-in and rejects malformed reset addresses', async () => {
  mockSession.mockResolvedValueOnce(null);
  render(<SetupCloudRestoreSection />);
  fireEvent.changeText(await screen.findByTestId('setup-auth-email'), 'invalid');
  fireEvent.changeText(screen.getByTestId('setup-password'), 'short');
  fireEvent.press(screen.getByTestId('setup-submit'));
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.invalidEmailError)).toBeTruthy();
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.shortPasswordError)).toBeTruthy();
  fireEvent.press(screen.getByTestId('setup-reset'));
  expect(cloudAuthService.signInWithEmail).not.toHaveBeenCalled();
  expect(cloudAuthService.requestPasswordReset).not.toHaveBeenCalled();
});

it('explains invalid credentials safely and loads spaces after a successful retry', async () => {
  mockSession.mockResolvedValueOnce(null);
  mockCloud.mockResolvedValue({ workplaces: [space('one')] } as never);
  jest
    .mocked(cloudAuthService.signInWithEmail)
    .mockRejectedValueOnce({ code: 'invalid_credentials', message: 'private detail' })
    .mockResolvedValueOnce({ session } as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.changeText(await screen.findByTestId('setup-auth-email'), 'ada@example.com');
  fireEvent.changeText(screen.getByTestId('setup-password'), 'password');
  fireEvent.press(screen.getByTestId('setup-submit'));
  expect(await screen.findByText(CLOUD_ACCOUNT_STRINGS.invalidCredentials)).toBeTruthy();
  expect(screen.queryByText('private detail')).toBeNull();
  fireEvent.press(screen.getByTestId('setup-submit'));
  expect(await screen.findByTestId('setup-cloud-space-one')).toBeTruthy();
});

it('can switch accounts after enrollment is revoked', async () => {
  jest
    .mocked(cloudAuthService.resolveEnrollment)
    .mockRejectedValueOnce(new SyncError('installation_revoked', 'INSTALLATION_REVOKED'));
  render(<SetupCloudRestoreSection />);
  await screen.findByText(CLOUD_ACCOUNT_STRINGS.installationRevokedError);
  fireEvent.press(screen.getByTestId('setup-cloud-switch-account'));
  await screen.findByText(CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle);
  expect(cloudAuthService.signOutLocal).toHaveBeenCalledTimes(1);
});

it('keeps sign-out review for local cloud data after a load failure', async () => {
  mockCloud.mockRejectedValueOnce(new Error('offline'));
  jest
    .mocked(listLocalWorkplacesWithSyncState)
    .mockResolvedValue([{ hasPendingPublish: true }] as never);
  render(<SetupCloudRestoreSection />);
  fireEvent.press(await screen.findByTestId('setup-cloud-switch-account'));
  await waitFor(() =>
    expect(AppNavigation.toCloudAccount).toHaveBeenCalledWith({ signOutReview: '1' }),
  );
  expect(cloudAuthService.signOutLocal).not.toHaveBeenCalled();
});

describe('slow cloud checks', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('offers retry if session lookup stalls and ignores a late response', async () => {
    let finish!: (value: never) => void;
    mockSession
      .mockReturnValueOnce(
        new Promise(resolve => {
          finish = resolve;
        }),
      )
      .mockResolvedValue(null);
    render(<SetupCloudRestoreSection />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(15000);
    });
    fireEvent.press(screen.getByText('Try again'));
    await act(async () => {
      finish(session as never);
    });
    expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle)).toBeTruthy();
    expect(cloudAuthService.resolveEnrollment).not.toHaveBeenCalled();
  });

  it('can switch accounts when enrollment hangs', async () => {
    jest.mocked(cloudAuthService.resolveEnrollment).mockReturnValueOnce(new Promise(() => {}));
    render(<SetupCloudRestoreSection />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(15000);
    });
    fireEvent.press(screen.getByTestId('setup-cloud-switch-account'));
    await act(async () => {});
    expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle)).toBeTruthy();
  });
});

it('does not discard the session result when the busy callback changes', async () => {
  let finish!: (value: null) => void;
  mockSession.mockReturnValueOnce(
    new Promise(resolve => {
      finish = resolve;
    }),
  );
  const view = render(<SetupCloudRestoreSection onBusyChange={() => {}} />);
  await act(async () => {});
  view.rerender(<SetupCloudRestoreSection onBusyChange={() => {}} />);
  await act(async () => {
    finish(null);
  });
  expect(screen.getByText(CLOUD_ACCOUNT_STRINGS.setupCloudRestoreTitle)).toBeTruthy();
});
