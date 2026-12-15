import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SetupCloudRestoreSection } from '../SetupCloudRestoreSection';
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
    ErrorStateView: ({ message }: { message: string }) => <Text>{message}</Text>,
  };
});
jest.mock('@/src/design-system', () => ({
  Stack: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/src/components/settings/CloudAuthCard', () => ({
  CloudAuthCard: () => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return <Text>Cloud sign in</Text>;
  },
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { finishSetupToDashboard: jest.fn(), toDashboard: jest.fn() },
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
  cloudAuthService: { getSession: jest.fn(), listCloudWorkplaces: jest.fn() },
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
  jest.mocked(listLocalWorkplacesWithSyncState).mockResolvedValue([]);
  jest
    .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
    .mockResolvedValue({ workplaceId: 'downloaded' } as never);
});
it('shows cloud authentication when signed out', async () => {
  mockSession.mockResolvedValueOnce(null);
  render(<SetupCloudRestoreSection onStartFreshSpace={jest.fn()} />);
  expect(await screen.findByText('Cloud sign in')).toBeTruthy();
});
it('automatically downloads the only cloud space and completes setup', async () => {
  mockCloud.mockResolvedValue({ workplaces: [space('one')] } as never);
  render(<SetupCloudRestoreSection onStartFreshSpace={jest.fn()} />);
  await waitFor(() => expect(AppNavigation.finishSetupToDashboard).toHaveBeenCalled());
  expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith('one', {
    activate: true,
  });
  expect(finishDeviceSetup).toHaveBeenCalledWith({
    displayName: { value: 'Ada', source: 'user_entered' },
  });
});
it('lets the user choose among several cloud spaces', async () => {
  mockCloud.mockResolvedValue({ workplaces: [space('one'), space('two')] } as never);
  render(<SetupCloudRestoreSection onStartFreshSpace={jest.fn()} />);
  fireEvent.press(await screen.findByTestId('setup-cloud-space-two'));
  await waitFor(() => expect(AppNavigation.finishSetupToDashboard).toHaveBeenCalled());
  expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith('two', {
    activate: true,
  });
});
it('offers fresh setup and restores a pending deletion', async () => {
  mockCloud.mockResolvedValue({ workplaces: [pending] } as never);
  const fresh = jest.fn();
  render(<SetupCloudRestoreSection onStartFreshSpace={fresh} />);
  fireEvent.press(await screen.findByTestId('setup-cloud-fresh-space'));
  expect(fresh).toHaveBeenCalled();
  fireEvent.press(screen.getByTestId('setup-cloud-restore-recover'));
  await waitFor(() =>
    expect(workplaceCloudDeletionService.restoreCloudWorkplace).toHaveBeenCalledWith('recover'),
  );
});

it('offers cloud-only spaces when a local space already exists', async () => {
  (preferences.device as { deviceRegistered: boolean }).deviceRegistered = true;
  jest
    .mocked(listLocalWorkplacesWithSyncState)
    .mockResolvedValue([{ cloudWorkplaceId: 'one' }] as never);
  mockCloud.mockResolvedValue({ workplaces: [space('one'), space('two')] } as never);
  render(<SetupCloudRestoreSection onStartFreshSpace={jest.fn()} />);
  fireEvent.press(await screen.findByTestId('setup-cloud-space-two'));
  expect(screen.queryByTestId('setup-cloud-space-one')).toBeNull();
  await waitFor(() => expect(AppNavigation.toDashboard).toHaveBeenCalled());
  expect(finishDeviceSetup).not.toHaveBeenCalled();
});
