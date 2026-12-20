import { fireEvent, render, screen, waitFor } from '@/src/testing/render';
import { RestoreSourceSlice } from '../RestoreSourceSlice';
import { pickAndPrepareRestore } from '../pickRestoreSource';

jest.mock('../pickRestoreSource', () => ({
  pickAndPrepareRestore: jest.fn(),
}));
jest.mock('@/src/services/sync', () => ({ isSupabaseConfigured: () => true }));
jest.mock('../SetupCloudRestoreSection', () => ({
  SetupCloudRestoreSection: () => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return <Text>Cloud sign-in</Text>;
  },
}));

it.each([true, false])(
  'offers the native file picker with cloud restore %s',
  async showCloudRestore => {
    jest.mocked(pickAndPrepareRestore).mockResolvedValue('cancelled');
    const onContinue = jest.fn();
    render(
      <RestoreSourceSlice
        isCompleting={false}
        showCloudRestore={showCloudRestore}
        onContinue={onContinue}
      />,
    );
    expect(Boolean(screen.queryByText('Cloud sign-in'))).toBe(showCloudRestore);
    fireEvent.press(screen.getByText('Choose backup file'));
    expect(pickAndPrepareRestore).toHaveBeenCalledWith('native', expect.any(Function));
    await waitFor(() => expect(screen.getByTestId('restore-plugin-native')).toBeEnabled());
    expect(onContinue).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('restore-plugin-csv'));
    expect(pickAndPrepareRestore).toHaveBeenLastCalledWith('csv', expect.any(Function));
    await waitFor(() => expect(screen.getByTestId('restore-plugin-native')).toBeEnabled());
  },
);
