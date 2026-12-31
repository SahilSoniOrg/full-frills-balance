import { setWebOAuthFailure } from '@/src/services/sync/webOAuthCallback';
import { storage } from '@/src/data/storage/storage';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useCloudAccountViewModel } from '@/src/features/settings/hooks/useCloudAccountViewModel';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import {
  cloudAuthService,
  listLocalWorkplacesWithSyncState,
  workplaceSnapshotSyncService,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { asWorkplaceId } from '@/src/types/ids';
import { act, renderHook, waitFor } from '@testing-library/react-native';

jest.mock('@/src/contexts/app-shell/AppRestartProvider', () => {
  const React = jest.requireActual('react');
  return { AppRestartContext: React.createContext(null) };
});
const mockSetWorkplaceId = jest.fn().mockResolvedValue(undefined);
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useOptionalWorkplace: () => ({ setWorkplaceId: mockSetWorkplaceId }),
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  useGlobalSyncStatus: () => ({
    byWorkplace: new Map(),
    totalIssues: 0,
    totalPendingEdits: 0,
    hasAnySyncError: false,
    isAnySyncing: false,
    hasAnySyncedWorkplace: false,
  }),
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: {
    toDataManagementSettings: jest.fn(),
    toDashboard: jest.fn(),
    finishSetupToDashboard: jest.fn(),
    toSyncConflicts: jest.fn(),
    toWorkplaceManagement: jest.fn(),
  },
}));

const mockSetupParams: { restore?: string; code?: string } = {};
const mockSetUserName = jest.fn();
jest.mock('@/src/hooks/useProfilePrefs', () => ({
  useProfilePrefs: () => ({ userName: 'Alex', setUserName: mockSetUserName }),
}));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockSetupParams }));
jest.mock('@/src/services/analytics', () => ({ analytics: { track: jest.fn() } }));
jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
  toast: { warning: jest.fn(), error: jest.fn(), success: jest.fn(), info: jest.fn() },
}));
jest.mock('@/src/services/WorkplaceService', () => ({
  workplaceService: { publishActiveWorkplace: jest.fn() },
}));

jest.mock('@/src/services/sync', () => {
  return {
    listLocalWorkplacesWithSyncState: jest.fn().mockResolvedValue([]),
    isSupabaseConfigured: () => true,
    cloudAuthService: {
      getSession: jest.fn().mockResolvedValue(null),
      subscribeToAuthStateChange: jest.fn(() => jest.fn()),
      getProfileUser: jest.fn(async session => session.user),
      enrollCurrentDevice: jest.fn(),
      resolveEnrollment: jest.fn(),
      listCloudWorkplaces: jest.fn().mockResolvedValue({ workplaces: [] }),
      listDeviceRegistrations: jest.fn().mockResolvedValue({ devices: [] }),
      signInWithEmail: jest.fn(),
      signInWithOAuth: jest.fn(),
      signUpWithEmail: jest.fn(),
      resendConfirmation: jest.fn().mockResolvedValue(undefined),
      requestPasswordReset: jest.fn(),
      updateDisplayName: jest.fn(),
    },
    cloudSignOutService: {
      inspectPreSignOutState: jest.fn(),
      syncBeforeSignOut: jest.fn(),
      confirmSignOutAndReset: jest.fn(),
    },
    workplaceSnapshotSyncService: {
      downloadCloudWorkplace: jest.fn(),
      publishLocalWorkplace: jest.fn(),
    },
    workplaceCloudDeletionService: {
      restoreCloudWorkplace: jest.fn(),
    },
    workplaceSyncWorker: { syncNow: jest.fn() },
    SyncError: class MockSyncError extends Error {
      code = 'auth_required';
    },
    isSyncError: (error: unknown, ...codes: string[]) =>
      error instanceof Error &&
      'code' in error &&
      (codes.length === 0 || codes.includes(String((error as { code?: unknown }).code))),
  };
});

const WORKPLACE_ID = asWorkplaceId('44444444-4444-4444-8444-444444444444');
const DOWNLOADED_LOCAL_WORKPLACE_ID = asWorkplaceId('55555555-5555-4555-8555-555555555555');

describe('useCloudAccountViewModel download', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete mockSetupParams.restore;
  });

  it('finishes the download before activating the new workplace when none exist locally', async () => {
    let releaseDownload: () => void = () => {};
    jest.mocked(workplaceSnapshotSyncService.downloadCloudWorkplace).mockImplementation(
      () =>
        new Promise(resolve => {
          releaseDownload = () => resolve({ workplaceId: DOWNLOADED_LOCAL_WORKPLACE_ID } as never);
        }),
    );

    const { result } = renderHook(() => useCloudAccountViewModel());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      void result.current.downloadCloudWorkplace(WORKPLACE_ID, 'Personal');
    });

    expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith(WORKPLACE_ID, {
      activate: true,
    });
    expect(workplaceService.publishActiveWorkplace).not.toHaveBeenCalled();
    expect(result.current.busyRow).toEqual({ id: WORKPLACE_ID, action: 'download' });

    await act(async () => {
      releaseDownload();
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.busyRow).toBeNull());

    await waitFor(() => expect(workplaceService.publishActiveWorkplace).toHaveBeenCalledTimes(1));
    expect(workplaceService.publishActiveWorkplace).toHaveBeenCalledWith(
      DOWNLOADED_LOCAL_WORKPLACE_ID,
    );
  });

  it('does not activate a workplace when the download fails', async () => {
    mockSetupParams.restore = '1';
    jest
      .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
      .mockRejectedValueOnce(new Error('offline'));

    const { result } = renderHook(() => useCloudAccountViewModel());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    act(() => {
      void result.current.downloadCloudWorkplace(WORKPLACE_ID, 'Personal');
    });

    await waitFor(() => expect(result.current.error).toBe('offline'));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(workplaceService.publishActiveWorkplace).not.toHaveBeenCalled();
    expect(AppNavigation.finishSetupToDashboard).not.toHaveBeenCalled();
    expect(result.current.busyRow).toBeNull();
  });

  it('leaves setup available until its first cloud workplace download succeeds', async () => {
    mockSetupParams.restore = '1';
    let resolveDownload: () => void = () => {};
    jest.mocked(workplaceSnapshotSyncService.downloadCloudWorkplace).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDownload = () => resolve({ workplaceId: DOWNLOADED_LOCAL_WORKPLACE_ID } as never);
        }),
    );

    const { result } = renderHook(() => useCloudAccountViewModel());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => {
      void result.current.downloadCloudWorkplace(WORKPLACE_ID, 'Personal');
    });
    expect(AppNavigation.finishSetupToDashboard).not.toHaveBeenCalled();

    await act(async () => {
      resolveDownload();
    });
    await waitFor(() => expect(AppNavigation.finishSetupToDashboard).toHaveBeenCalledTimes(1));
  });
});

test('keeps a successful sign-in visible when device enrollment fails', async () => {
  const session = {
    user: { id: 'account', email: 'a@example.test', user_metadata: { display_name: 'Alex' } },
  } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest.mocked(cloudAuthService.signInWithEmail).mockImplementation(async () => {
    jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
    return { session, user: { id: 'account' } } as never;
  });
  jest.mocked(cloudAuthService.resolveEnrollment).mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  act(() => {
    result.current.setEmail('a@example.test');
    result.current.setPassword('password');
  });
  await act(async () => {
    await result.current.submitAuth();
  });
  expect(result.current.session).toEqual(session);
  expect(result.current.cloudError).toBe('offline');
  expect(result.current.postAuthGuidance).toBe(true);
  act(() => result.current.dismissPostAuthGuidance());
  expect(result.current.postAuthGuidance).toBe(false);
});

test('signs out of the last cloud workplace without requesting an app reset', async () => {
  const { cloudSignOutService } = jest.requireMock('@/src/services/sync');
  const { toast } = jest.requireMock('@/src/services/feedback/alerts');
  const { AppRestartContext } = jest.requireMock('@/src/contexts/app-shell/AppRestartProvider');
  const React = jest.requireActual<typeof import('react')>('react');
  const restart = { beginReset: jest.fn(), cancelReset: jest.fn(), requireRestart: jest.fn() };
  cloudSignOutService.inspectPreSignOutState.mockResolvedValue({});
  cloudSignOutService.confirmSignOutAndReset.mockResolvedValue({
    remainingLocalWorkplaceCount: 0,
    resetWarnings: [],
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(AppRestartContext.Provider, { value: restart }, children);
  const { result } = renderHook(() => useCloudAccountViewModel(), { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  await act(async () => {
    await result.current.requestSignOut();
  });
  await act(async () => {
    await result.current.confirmSignOut();
  });
  expect(restart.beginReset).not.toHaveBeenCalled();
  expect(restart.requireRestart).not.toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalledWith('Signed out of Cloud Account.', {
    retainOnRemount: true,
  });
});

test('shows guidance after OAuth creates a session', async () => {
  const session = {
    user: { id: 'oauth-account', user_metadata: { display_name: 'Alex' } },
  } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest.mocked(cloudAuthService.signInWithOAuth).mockImplementation(async () => {
    jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
    return session;
  });
  jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({} as never);
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  await act(async () => {
    await result.current.submitOAuth('google');
  });
  expect(result.current.postAuthGuidance).toBe(true);
});

test('guided selection opens sync disclosure for a local-only workplace', async () => {
  const session = { user: { id: 'account', user_metadata: { display_name: 'Alex' } } } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
  jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({} as never);
  jest.mocked(listLocalWorkplacesWithSyncState).mockResolvedValueOnce([
    {
      workplaceId: WORKPLACE_ID,
      name: 'Personal',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      cloudWorkplaceId: null,
      syncMode: 'off',
      lastSyncedAt: null,
      lastSyncError: null,
      syncPausedReason: null,
      cloudDeletionExpiresAt: null,
      hasPendingPublish: false,
      lastAcceptedCheckpoint: 0,
    },
  ] as never);
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.unifiedWorkplaces).toHaveLength(1));
  act(() => result.current.selectPostAuthWorkplace(result.current.unifiedWorkplaces[0]));
  expect(result.current.publishTarget).toEqual({
    workplaceId: WORKPLACE_ID,
    name: 'Personal',
    accountId: 'account',
    accountName: 'account',
  });
});

test('guided selection downloads a cloud-only workplace', async () => {
  delete mockSetupParams.restore;
  const session = { user: { id: 'account', user_metadata: { display_name: 'Alex' } } } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
  jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({} as never);
  jest.mocked(listLocalWorkplacesWithSyncState).mockReset().mockResolvedValue([]);
  jest.mocked(cloudAuthService.listCloudWorkplaces).mockResolvedValueOnce({
    workplaces: [
      {
        workplaceId: WORKPLACE_ID,
        name: 'Cloud',
        defaultCurrencyCode: 'INR',
        lifecycleStatus: 'active',
      },
    ],
  } as never);
  jest
    .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
    .mockResolvedValueOnce({ workplaceId: DOWNLOADED_LOCAL_WORKPLACE_ID } as never);
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.unifiedWorkplaces).toHaveLength(1));
  await act(async () => {
    result.current.selectPostAuthWorkplace(result.current.unifiedWorkplaces[0]);
  });
  await waitFor(() =>
    expect(workplaceSnapshotSyncService.downloadCloudWorkplace).toHaveBeenCalledWith(WORKPLACE_ID, {
      activate: true,
    }),
  );
});

test('guided download activates the workplace when local workplaces already exist', async () => {
  delete mockSetupParams.restore;
  mockSetWorkplaceId.mockClear();
  const session = { user: { id: 'account', user_metadata: { display_name: 'Alex' } } } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
  jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({} as never);
  jest
    .mocked(listLocalWorkplacesWithSyncState)
    .mockReset()
    .mockResolvedValue([
      {
        workplaceId: DOWNLOADED_LOCAL_WORKPLACE_ID,
        name: 'Local',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        cloudWorkplaceId: null,
      },
    ] as never);
  jest
    .mocked(cloudAuthService.listCloudWorkplaces)
    .mockReset()
    .mockResolvedValue({
      workplaces: [
        {
          workplaceId: WORKPLACE_ID,
          name: 'Cloud',
          defaultCurrencyCode: 'INR',
          lifecycleStatus: 'active',
        },
      ],
    } as never);
  jest
    .mocked(workplaceSnapshotSyncService.downloadCloudWorkplace)
    .mockResolvedValue({ workplaceId: WORKPLACE_ID } as never);
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.unifiedWorkplaces).toHaveLength(2));
  act(() => result.current.selectPostAuthWorkplace(result.current.unifiedWorkplaces[1]));
  await waitFor(() => expect(mockSetWorkplaceId).toHaveBeenCalledWith(WORKPLACE_ID));
});

test('pending signup is scoped to its email without changing the device name', async () => {
  storage.remove('cloud_confirmation_email');
  jest.clearAllMocks();
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest
    .mocked(cloudAuthService.signUpWithEmail)
    .mockResolvedValue({ user: { id: 'new' }, session: null } as never);
  const { result, unmount } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  act(() => {
    result.current.setAuthMode('signUp');
    result.current.setEmail('new@example.com');
    result.current.setPassword('password');
    result.current.setProfileName('New Name');
  });
  await act(async () => {
    await result.current.submitAuth();
  });
  expect(result.current.confirmationEmail).toBe('new@example.com');
  expect(mockSetUserName).not.toHaveBeenCalled();
  await act(async () => {
    await result.current.resendConfirmation();
  });
  expect(cloudAuthService.resendConfirmation).toHaveBeenCalledWith('new@example.com');
  act(() => result.current.changeConfirmationEmail());
  expect(result.current.confirmationPending).toBe(false);
  expect(result.current.authMode).toBe('signUp');
  unmount();
  storage.remove('cloud_confirmation_email');
});

test('keeping the device name is local and remains resolved after reopening', async () => {
  const accountId = 'name-resolution-account';
  const key = `cloud_profile_name_resolved:${accountId}`;
  storage.remove(key);
  const session = {
    user: { id: accountId, user_metadata: { display_name: 'Account Name' } },
  } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
  jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({} as never);
  jest.mocked(listLocalWorkplacesWithSyncState).mockResolvedValue([]);
  const first = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(first.result.current.profileChoice).toBe(true));
  await act(async () => {
    await first.result.current.chooseProfileName('device');
  });
  expect(cloudAuthService.updateDisplayName).not.toHaveBeenCalled();
  expect(first.result.current.profileChoice).toBe(false);
  first.unmount();
  const second = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(second.result.current.session).not.toBeNull());
  expect(second.result.current.profileChoice).toBe(false);
  second.unmount();
  storage.remove(key);
});

test('loads local workplaces while signed out', async () => {
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest.mocked(listLocalWorkplacesWithSyncState).mockResolvedValue([
    {
      workplaceId: WORKPLACE_ID,
      name: 'Local',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      cloudWorkplaceId: null,
    },
  ] as never);
  const hook = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(hook.result.current.unifiedWorkplaces).toHaveLength(1));
  expect(hook.result.current.unifiedWorkplaces[0].name).toBe('Local');
  hook.unmount();
});

test('preserves a revoked enrollment error for the Spaces warning', async () => {
  const session = { user: { id: 'account', email: 'a@example.test', user_metadata: {} } } as never;
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(session);
  jest
    .mocked(cloudAuthService.resolveEnrollment)
    .mockRejectedValue(
      Object.assign(new Error('INSTALLATION_REVOKED'), { code: 'installation_revoked' }),
    );
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.cloudErrorRevoked).toBe(true);
  expect(result.current.cloudError).toBe(CLOUD_ACCOUNT_STRINGS.installationRevokedError);
});

test('shows the sign-out sync failure details in the review warning', async () => {
  const { cloudSignOutService } = jest.requireMock('@/src/services/sync');
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  const summary = {
    pendingEditCount: 0,
    pendingPublishCount: 0,
    conflictCount: 0,
    failedUploadCount: 0,
    pausedWorkplaceCount: 1,
    syncErrors: [],
  };
  cloudSignOutService.syncBeforeSignOut.mockResolvedValue({
    failedWorkplaceCount: 1,
    summary,
    errors: [`Books: ${CLOUD_ACCOUNT_STRINGS.installationRevokedError}`],
  });
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  await act(async () => {
    await result.current.syncBeforeSignOut();
  });
  expect(result.current.signOutWarning).toContain(CLOUD_ACCOUNT_STRINGS.installationRevokedError);
});

test('offers guidance once after a browser callback restores a session', async () => {
  mockSetupParams.code = 'callback';
  try {
    jest
      .mocked(cloudAuthService.getSession)
      .mockResolvedValue({ user: { id: 'account', user_metadata: {} } } as never);
    jest.mocked(cloudAuthService.resolveEnrollment).mockResolvedValue({} as never);
    const { result } = renderHook(() => useCloudAccountViewModel());
    await waitFor(() => expect(result.current.postAuthGuidance).toBe(true));
    act(() => {
      result.current.dismissPostAuthGuidance();
      result.current.retry();
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.postAuthGuidance).toBe(false);
  } finally {
    delete mockSetupParams.code;
  }
});

test('unconfirmed sign-in offers resend and returns to sign-in', async () => {
  storage.remove('cloud_confirmation_email');
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest
    .mocked(cloudAuthService.signInWithEmail)
    .mockRejectedValueOnce({ code: 'email_not_confirmed' });
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  act(() => {
    result.current.setEmail(' a@example.test ');
    result.current.setPassword('password');
  });
  await act(async () => {
    await result.current.submitAuth();
  });
  expect(result.current.confirmationEmail).toBe('a@example.test');
  expect(result.current.password).toBe('');
  await act(async () => {
    await result.current.resendConfirmation();
  });
  expect(cloudAuthService.resendConfirmation).toHaveBeenCalledWith('a@example.test');
  act(() => result.current.changeConfirmationEmail());
  expect(result.current.authMode).toBe('signIn');
  expect(result.current.confirmationPending).toBe(false);
});

test('changing modes clears a failed sign-in and field validation', async () => {
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest
    .mocked(cloudAuthService.signInWithEmail)
    .mockRejectedValueOnce({ code: 'invalid_credentials' });
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  act(() => {
    result.current.setEmail('a@example.test');
    result.current.setPassword('password');
  });
  await act(async () => {
    await result.current.submitAuth();
  });
  expect(result.current.authError).toBe(CLOUD_ACCOUNT_STRINGS.invalidCredentials);
  act(() => result.current.setAuthMode('signUp'));
  expect(result.current.authError).toBeNull();
  act(() => result.current.setPassword('x'));
  await act(async () => {
    await result.current.submitAuth();
  });
  expect(result.current.passwordError).toBeTruthy();
  act(() => result.current.setAuthMode('signIn'));
  expect(result.current.passwordError).toBeNull();
});

test('a failed callback reaches the next login form and clears when the user retries', async () => {
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  setWebOAuthFailure(true);
  const { result } = renderHook(() => useCloudAccountViewModel());
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.authError).toBe(CLOUD_ACCOUNT_STRINGS.oauthFailed);
  act(() => result.current.setEmail('a@example.test'));
  expect(result.current.authError).toBeNull();
});
