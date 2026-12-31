import { act, renderHook, waitFor } from '@testing-library/react-native';
import { cloudAuthService } from '@/src/services/sync';
import { refreshAccountDevices, useAccountDevices } from '../useAccountDevices';

jest.mock('@/src/services/sync', () => ({
  isSupabaseConfigured: () => true,
  cloudAuthService: {
    getSession: jest.fn(),
    listDeviceRegistrations: jest.fn(),
    subscribeToAuthStateChange: jest.fn(),
  },
}));

const session = (id: string) => ({ user: { id } }) as never;
let authChanged: () => void;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(cloudAuthService.subscribeToAuthStateChange).mockImplementation(listener => {
    authChanged = () => listener(null);
    return jest.fn();
  });
});

test('shares the loaded list and count between subscribers', async () => {
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session('a'));
  jest
    .mocked(cloudAuthService.listDeviceRegistrations)
    .mockResolvedValue({ devices: [{ deviceId: 'one' }] } as never);
  const first = renderHook(() => useAccountDevices());
  const second = renderHook(() => useAccountDevices());
  await waitFor(() => expect(first.result.current.status).toBe('ready'));
  expect(second.result.current).toEqual(first.result.current);
  expect(first.result.current.count).toBe(1);
  expect(cloudAuthService.listDeviceRegistrations).toHaveBeenCalledTimes(1);
  first.unmount();
  second.unmount();
});

test('discards an old account response after an auth change', async () => {
  let resolveOld!: (value: never) => void;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session('a'));
  jest.mocked(cloudAuthService.listDeviceRegistrations).mockReturnValueOnce(
    new Promise(resolve => {
      resolveOld = resolve;
    }),
  );
  const hook = renderHook(() => useAccountDevices());
  await waitFor(() => expect(cloudAuthService.listDeviceRegistrations).toHaveBeenCalled());
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  act(() => authChanged());
  await act(async () => {
    resolveOld({ devices: [{ deviceId: 'old' }] } as never);
  });
  await waitFor(() => expect(hook.result.current.status).toBe('signed_out'));
  expect(hook.result.current.devices).toBeNull();
  hook.unmount();
});

test('allows retry after a failed load', async () => {
  jest
    .mocked(cloudAuthService.getSession)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(null);
  const hook = renderHook(() => useAccountDevices());
  await waitFor(() => expect(hook.result.current.status).toBe('error'));
  await act(async () => {
    await refreshAccountDevices();
  });
  expect(hook.result.current.status).toBe('signed_out');
  hook.unmount();
});
