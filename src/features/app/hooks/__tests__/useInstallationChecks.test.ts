import { renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { cloudAuthService } from '@/src/services/sync/CloudAuthService';
import { requestInstallationCheck } from '@/src/services/sync/installationChecks';
import { workplaceSyncWorker } from '@/src/services/sync/WorkplaceSyncWorker';
import { toast } from '@/src/services/feedback/alerts';
import { useInstallationChecks } from '../useInstallationChecks';

let mockAuthChange: (event: string, session: object) => void;
const mockUnsubscribe = jest.fn();
jest.mock('@/src/services/sync/supabaseClient', () => ({
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({
    auth: {
      onAuthStateChange: (callback: typeof mockAuthChange) => {
        mockAuthChange = callback;
        return { data: { subscription: { unsubscribe: mockUnsubscribe } } };
      },
    },
  }),
}));
jest.mock('@/src/services/sync/CloudAuthService', () => ({
  cloudAuthService: { checkInstallation: jest.fn() },
}));
jest.mock('@/src/services/sync/WorkplaceSyncWorker', () => ({
  workplaceSyncWorker: { catchUpAll: jest.fn() },
}));
jest.mock('@/src/services/feedback/alerts', () => ({ toast: { warning: jest.fn() } }));

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('checks without an open Space, defers auth events, retries on foreground and cleans up', async () => {
  jest.useFakeTimers();
  let onChange!: (state: string) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, callback) => {
    onChange = callback as (state: string) => void;
    return { remove: jest.fn() };
  });
  const check = jest.mocked(cloudAuthService.checkInstallation).mockResolvedValue('unchanged');
  const hook = renderHook(() => useInstallationChecks());
  await jest.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(1);
  check.mockResolvedValueOnce('signed_out');
  mockAuthChange('SIGNED_IN', {});
  requestInstallationCheck();
  expect(check).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(2);
  expect(toast.warning).toHaveBeenCalledTimes(1);
  check.mockResolvedValueOnce('resumed');
  onChange('active');
  await jest.advanceTimersByTimeAsync(1);
  expect(workplaceSyncWorker.catchUpAll).toHaveBeenCalledWith('manual');
  hook.unmount();
  expect(mockUnsubscribe).toHaveBeenCalled();
  requestInstallationCheck();
  await jest.advanceTimersByTimeAsync(61000);
  expect(check).toHaveBeenCalledTimes(3);
});
