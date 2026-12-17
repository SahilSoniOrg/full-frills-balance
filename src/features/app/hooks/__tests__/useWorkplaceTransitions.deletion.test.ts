import { act, renderHook } from '@testing-library/react-native';
import { asWorkplaceId } from '@/src/types/ids';
import { workplaceService } from '@/src/services/WorkplaceService';
import { sharingRuntime } from '@/src/services/SharingService';
import type { LaunchCoordinatorState } from '../../LaunchCoordinator.types';
import { useWorkplaceTransitions } from '../useWorkplaceTransitions';

jest.mock('expo-router', () => ({
  useRouter: () => ({}),
  useNavigationContainerRef: () => ({}),
}));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { deleteWorkplace: jest.fn() },
}));
jest.mock('@/src/services/SharingService', () => ({
  sharingRuntime: { beginWorkplaceTransition: jest.fn() },
}));
jest.mock('@/src/services/reactive/evictWorkplaceReactiveCaches', () => ({
  evictWorkplaceReactiveCaches: jest.fn(),
}));

const workplaceId = asWorkplaceId('home');
const state = {
  kind: 'open',
  workplaceId,
  workplace: { id: workplaceId, name: 'Home', icon: 'briefcase', defaultCurrencyCode: 'USD' },
} as LaunchCoordinatorState;

describe('active workplace deletion lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(sharingRuntime.beginWorkplaceTransition).mockReturnValue(jest.fn());
  });

  it.each([
    { status: 'committed' as const, warnings: [] },
    { status: 'committed_with_warnings' as const, warnings: ['cleanup failed'] },
  ])('delivers $status after the coordinator unmounts', async expected => {
    const releaseSharing = jest.fn();
    jest.mocked(sharingRuntime.beginWorkplaceTransition).mockReturnValueOnce(releaseSharing);
    let finish!: (result: typeof expected) => void;
    jest.mocked(workplaceService.deleteWorkplace).mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
    const { result, unmount } = renderHook(() => useWorkplaceTransitions(state));
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = result.current.deleteWorkplace(workplaceId).then(
        value => ({ value }),
        error => ({ error }),
      );
    });
    expect(workplaceService.deleteWorkplace).toHaveBeenCalledWith(workplaceId, undefined);
    unmount();
    await act(async () => {});
    expect(releaseSharing).not.toHaveBeenCalled();
    await act(async () => finish(expected));
    await expect(outcome).resolves.toEqual({ value: expected });
    expect(releaseSharing).toHaveBeenCalledTimes(1);
  });

  it('delivers the actual deletion error after the coordinator unmounts', async () => {
    let fail!: (error: Error) => void;
    jest.mocked(workplaceService.deleteWorkplace).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const { result, unmount } = renderHook(() => useWorkplaceTransitions(state));
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = result.current.deleteWorkplace(workplaceId).then(
        value => ({ value }),
        error => ({ error }),
      );
    });
    unmount();
    const failure = new Error('database deletion failed');
    await act(async () => fail(failure));
    await expect(outcome).resolves.toEqual({ error: failure });
  });
});
