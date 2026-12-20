import { act, renderHook, waitFor } from '@testing-library/react-native';
import { analytics } from '@/src/services/analytics';
import { cloudAuthService, isSupabaseConfigured } from '@/src/services/sync';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { usePersonalizationViewModel } from '../usePersonalizationViewModel';

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));

jest.mock('@/src/hooks/useProfilePrefs', () => ({
  useProfilePrefs: jest.fn(),
}));

jest.mock('@/src/services/sync', () => ({
  isSupabaseConfigured: jest.fn(() => false),
  cloudAuthService: {
    getSession: jest.fn(),
    updateDisplayName: jest.fn(),
    subscribeToAuthStateChange: jest.fn(() => jest.fn()),
  },
}));

jest.mock('@/src/services/analytics', () => ({
  analytics: {
    trackFeatureUsage: jest.fn(),
  },
}));

const mockUseProfilePrefs = useProfilePrefs as jest.Mock;
const mockPersistUserName = jest.fn();
const mockTrackFeatureUsage = analytics.trackFeatureUsage as jest.Mock;

let currentUserName = 'Alice';

describe('usePersonalizationViewModel', () => {
  beforeEach(() => {
    currentUserName = 'Alice';
    jest.mocked(isSupabaseConfigured).mockReturnValue(false);
    jest.mocked(cloudAuthService.getSession).mockReset();
    jest.mocked(cloudAuthService.updateDisplayName).mockReset();
    mockPersistUserName.mockReset();
    mockTrackFeatureUsage.mockReset();
    mockUseProfilePrefs.mockImplementation(() => ({
      userName: currentUserName,
      setUserName: mockPersistUserName,
    }));
  });

  it('follows external name changes while the draft is clean', () => {
    const { result, rerender } = renderHook(() => usePersonalizationViewModel());

    expect(result.current.draftName).toBe('Alice');

    currentUserName = 'Remote';
    rerender(undefined);

    expect(result.current.draftName).toBe('Remote');
  });

  it('preserves an active edit across an external name change', () => {
    const { result, rerender } = renderHook(() => usePersonalizationViewModel());

    act(() => result.current.setDraftName('Local edit'));
    currentUserName = 'Remote';
    rerender(undefined);

    expect(result.current.draftName).toBe('Local edit');
  });

  it('trims and persists a changed name once', async () => {
    const { result } = renderHook(() => usePersonalizationViewModel());

    act(() => result.current.setDraftName('  New name  '));
    act(() => result.current.commitName());

    await waitFor(() => expect(mockPersistUserName).toHaveBeenCalledTimes(1));
    expect(mockPersistUserName).toHaveBeenCalledWith('New name');
    expect(mockTrackFeatureUsage).toHaveBeenCalledWith('settings', 'change_name', {
      name_length: 8,
    });
    expect(result.current.draftName).toBe('New name');
  });

  it('restores the persisted value for whitespace-only input', () => {
    const { result } = renderHook(() => usePersonalizationViewModel());

    act(() => result.current.setDraftName('   '));
    act(() => result.current.commitName());

    expect(mockPersistUserName).not.toHaveBeenCalled();
    expect(result.current.draftName).toBe('Alice');
  });
  it('tracks dirty state, offers a local fallback after an account failure, and clears it on device save', async () => {
    jest.mocked(isSupabaseConfigured).mockReturnValue(true);
    jest
      .mocked(cloudAuthService.getSession)
      .mockResolvedValue({ user: { id: 'account', email: 'a@example.test' } } as never);
    jest.mocked(cloudAuthService.updateDisplayName).mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePersonalizationViewModel());
    expect(result.current.isDirty).toBe(false);
    expect(result.current.canSaveLocalFallback).toBe(false);

    act(() => result.current.setDraftName('   '));
    expect(result.current.isDirty).toBe(false);

    act(() => result.current.setDraftName('New name'));
    expect(result.current.isDirty).toBe(true);

    act(() => result.current.commitName());
    await waitFor(() => expect(result.current.profileError).toBe('offline'));
    expect(mockPersistUserName).not.toHaveBeenCalled();
    expect(result.current.draftName).toBe('New name');
    expect(result.current.isDirty).toBe(true);
    expect(result.current.canSaveLocalFallback).toBe(true);

    act(() => result.current.commitName('device'));
    await waitFor(() => expect(mockPersistUserName).toHaveBeenCalledWith('New name'));
    expect(result.current.profileError).toBeNull();
    expect(result.current.canSaveLocalFallback).toBe(false);
    expect(result.current.isDirty).toBe(false);
  });
  it('does not send a draft to a different account after switching', async () => {
    jest.mocked(isSupabaseConfigured).mockReturnValue(true);
    jest
      .mocked(cloudAuthService.getSession)
      .mockResolvedValueOnce({ user: { id: 'first' } } as never)
      .mockResolvedValue({ user: { id: 'second' } } as never);
    const { result } = renderHook(() => usePersonalizationViewModel());
    act(() => result.current.setDraftName('New name'));
    act(() => result.current.commitName());
    await waitFor(() => expect(result.current.profileError).toBeTruthy());
    expect(cloudAuthService.updateDisplayName).not.toHaveBeenCalled();
    expect(mockPersistUserName).not.toHaveBeenCalled();
  });

  it('clears connected profile status immediately when auth state signs out', async () => {
    let listener: ((session: null) => void) | undefined;
    jest.mocked(isSupabaseConfigured).mockReturnValue(true);
    jest
      .mocked(cloudAuthService.getSession)
      .mockResolvedValue({ user: { id: 'account', email: 'a@example.test' } } as never);
    jest.mocked(cloudAuthService.subscribeToAuthStateChange).mockImplementation(cb => {
      listener = cb;
      return jest.fn();
    });

    const { result } = renderHook(() => usePersonalizationViewModel());
    await waitFor(() => expect(result.current.profileStatus).toContain('a@example.test'));

    act(() => listener?.(null));
    expect(result.current.profileStatus).toBe('Local profile on this device');
  });
});
