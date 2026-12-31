import { getWebOAuthFailure, setWebOAuthFailure } from '../webOAuthCallback';
import {
  withAccountTransitionLock,
  beginAccountTransition,
  completeAccountTransition,
} from '../accountTransitionLock';
import type { SupabaseClient } from '@supabase/supabase-js';
import { asWorkplaceId } from '@/src/types/ids';
import { Platform } from 'react-native';
import { getOAuthSupabaseClient, saveProfileName } from '../supabaseClient';
import { CloudAuthService } from '../CloudAuthService';
import {
  clearCloudSyncIdentity,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from '../deviceEnrollmentStore';
jest.mock('../supabaseClient', () => ({
  clearOAuthSessionLocally: jest.fn().mockResolvedValue(undefined),
  saveProfileName: jest.fn(),
  isOAuthFlowPending: jest.fn(() => false),
  setOAuthFlowPending: jest.fn(),
  getOAuthSupabaseClient: jest.fn(() => ({
    auth: { signOut: jest.fn().mockResolvedValue({ error: null }) },
  })),
}));

const userId = '11111111-1111-4111-8111-111111111111';
const workplaceId = asWorkplaceId('44444444-4444-4444-8444-444444444444');
const deviceIds = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const enrollmentByKey = new Map<string, string>();
const rpc = jest.fn(
  async (
    method: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }> => {
    if (method === 'enroll_device') {
      const key = String(args?.p_installation_key);
      let deviceId = enrollmentByKey.get(key);
      if (!deviceId) {
        deviceId = deviceIds[enrollmentByKey.size];
        enrollmentByKey.set(key, deviceId);
      }
      return {
        data: {
          userId,
          deviceId,
          installationKey: key,
          platform: args?.p_platform,
        },
        error: null,
      };
    }
    if (method === 'list_cloud_workplaces') {
      return {
        data: {
          workplaces: [
            {
              workplaceId,
              name: 'Personal',
              icon: 'briefcase',
              defaultCurrencyCode: 'INR',
              updatedAt: 1796295000000,
              lifecycleStatus: 'active',
            },
            {
              workplaceId: '55555555-5555-4555-8555-555555555555',
              name: 'Archived books',
              icon: 'briefcase',
              defaultCurrencyCode: 'INR',
              updatedAt: 1796294000000,
              lifecycleStatus: 'deletion_pending',
              deletionExpiresAt: 1798887000000,
              canRestore: true,
            },
          ],
        },
        error: null,
      };
    }
    return { data: { workplaces: [] }, error: null };
  },
);
const auth = {
  getSession: jest.fn(async () => ({
    data: { session: { access_token: 'original-token', user: { id: userId } } },
    error: null,
  })),
  signUp: jest.fn(async () => ({ data: {}, error: null })),
  resend: jest.fn(async () => ({ error: null })),
  getUser: jest.fn(async () => ({ data: { user: { id: userId } }, error: null })),
  signInWithPassword: jest.fn(async () => ({ data: {}, error: null })),
  signOut: jest.fn(async () => ({ error: null })),
};
const service = new CloudAuthService({ auth, rpc } as unknown as SupabaseClient);

beforeEach(() => {
  clearCloudSyncIdentity();
  enrollmentByKey.clear();
  jest.clearAllMocks();
});

test('enrollment retries preserve the device id; a different installation receives a different device', async () => {
  const first = await service.enrollCurrentDevice();
  const retry = await service.enrollCurrentDevice();
  expect(retry.deviceId).toBe(first.deviceId);
  expect(retry.installationKey).toBe(first.installationKey);

  clearCloudSyncIdentity();
  const second = await service.enrollCurrentDevice();
  expect(second.installationKey).not.toBe(first.installationKey);
  expect(second.deviceId).not.toBe(first.deviceId);
});

test('resolveEnrollment reuses the cached device without calling enroll_device again', async () => {
  await service.enrollCurrentDevice();
  rpc.mockClear();
  const enrollment = await service.resolveEnrollment();
  expect(enrollment.deviceId).toBe(deviceIds[0]);
  expect(rpc).not.toHaveBeenCalled();
});

test('authentication and enrollment only call identity and enrollment APIs', async () => {
  await service.signUpWithEmail({
    email: 'a@example.test',
    password: 'password',
    displayName: 'Alex',
  });
  expect(auth.signUp).toHaveBeenCalledWith({
    email: 'a@example.test',
    password: 'password',
    options: { data: { display_name: 'Alex' } },
  });
  await service.signInWithEmail({ email: 'a@example.test', password: 'password' });
  await service.enrollCurrentDevice();
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['enroll_device']);
});

test('lists active and pending cloud workplaces with the enrolled device ID', async () => {
  const result = await service.listCloudWorkplaces();
  expect(result.workplaces).toHaveLength(2);
  expect(result.workplaces[0].workplaceId).toBe(workplaceId);
  expect(result.workplaces[0].lifecycleStatus).toBe('active');
  expect(result.workplaces[1].lifecycleStatus).toBe('deletion_pending');
  expect(auth.getSession).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith(
    'list_cloud_workplaces',
    expect.objectContaining({
      p_origin_device_id: deviceIds[0],
    }),
  );
});

test('requires an active session before calling workplace RPCs even with a cached enrollment', async () => {
  const enrollment = await service.enrollCurrentDevice();
  auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null } as never);
  await expect(service.listCloudWorkplaces(enrollment)).rejects.toMatchObject({
    name: 'SyncError',
    code: 'auth_required',
  });
});

test('clears cached device enrollment on sign-in switch', async () => {
  await service.enrollCurrentDevice();
  expect(getCachedDeviceEnrollment()).not.toBeNull();
  await service.signInWithEmail({ email: 'b@example.test', password: 'password' });
  expect(getCachedDeviceEnrollment()).toBeNull();
});

test('rejects a supplied enrollment belonging to another account', async () => {
  const enrollment = await service.enrollCurrentDevice();
  auth.getSession.mockResolvedValueOnce({
    data: { session: { access_token: 'other-token', user: { id: 'another-account' } } },
    error: null,
  } as never);
  await expect(service.resolveEnrollment(enrollment)).rejects.toThrow('Account changed');
});

test('does not cache an enrollment if the account changes during enrollment', async () => {
  auth.getSession
    .mockResolvedValueOnce({
      data: { session: { access_token: 'original-token', user: { id: userId } } },
      error: null,
    } as never)
    .mockResolvedValueOnce({
      data: { session: { access_token: 'other-token', user: { id: 'another-account' } } },
      error: null,
    } as never);
  await expect(service.enrollCurrentDevice()).rejects.toThrow('Account changed');
  expect(getCachedDeviceEnrollment()).toBeNull();
});

test('failed sign-out clears enrollment but preserves the installation identity', async () => {
  const key = getInstallationKey();
  await service.enrollCurrentDevice();
  expect(getCachedDeviceEnrollment()).not.toBeNull();
  auth.signOut.mockResolvedValueOnce({ error: { message: 'offline' } } as never);

  await expect(service.signOutLocal()).rejects.toThrow('offline');
  expect(auth.signOut).toHaveBeenCalledTimes(1);
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(getCachedDeviceEnrollment()).toBeNull();
  expect(getInstallationKey()).toBe(key);
});

test('maps cross-user and foreign-device errors at the boundary', async () => {
  const enrollment = await service.enrollCurrentDevice();

  rpc.mockResolvedValueOnce({ data: null, error: { message: 'WORKPLACE_ACCESS_DENIED' } });
  await expect(service.listCloudWorkplaces(enrollment)).rejects.toMatchObject({
    name: 'SyncError',
    code: 'access_denied',
  });

  rpc.mockResolvedValueOnce({ data: null, error: { message: 'DEVICE_NOT_ENROLLED' } });
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'DEVICE_NOT_ENROLLED' } });
  await expect(service.listCloudWorkplaces(enrollment)).rejects.toMatchObject({
    name: 'SyncError',
    code: 'device_not_enrolled',
  });
});

test('writes the display name only for the account that initiated the edit', async () => {
  await service.updateDisplayName(userId, '  Alex  ');
  expect(saveProfileName).toHaveBeenCalledWith('original-token', 'Alex');
  await expect(service.updateDisplayName('another-account', 'Alex')).rejects.toThrow(
    'Account changed',
  );
  expect(saveProfileName).toHaveBeenCalledTimes(1);
});

test('rejects a name edit if the account changes while the request is in flight', async () => {
  jest.mocked(saveProfileName).mockImplementationOnce(async () => {
    auth.getSession.mockResolvedValueOnce({
      data: { session: { access_token: 'second-token', user: { id: 'other-id' } } },
      error: null,
    });
  });
  await expect(service.updateDisplayName(userId, 'Alex')).rejects.toThrow('Account changed');
  expect(saveProfileName).toHaveBeenCalledWith('original-token', 'Alex');
});

test('signup clears enrollment while retaining the installation key', async () => {
  const previousKey = getInstallationKey();
  await service.enrollCurrentDevice();
  await service.signUpWithEmail({
    email: 'new@example.test',
    password: 'password',
    displayName: 'New',
  });
  expect(getInstallationKey()).toBe(previousKey);
  expect(getCachedDeviceEnrollment()).toBeNull();
  await service.resendConfirmation(' new@example.test ');
  expect(auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'new@example.test' });
});

test('account changes wait until a local restore has finished committing', async () => {
  let finishCommit!: () => void;
  let commitStarted!: () => void;
  const started = new Promise<void>(resolve => {
    commitStarted = resolve;
  });
  const pendingCommit = new Promise<void>(resolve => {
    finishCommit = resolve;
  });
  const restore = withAccountTransitionLock(async () => {
    commitStarted();
    await pendingCommit;
  });
  await started;

  const signIn = service.signInWithEmail({ email: 'new@example.test', password: 'password' });
  await Promise.resolve();
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
  finishCommit();
  await restore;
  await signIn;
  expect(auth.signInWithPassword).toHaveBeenCalledWith({
    email: 'new@example.test',
    password: 'password',
  });
});

test('a failed local restore does not block later sign-out', async () => {
  await expect(
    withAccountTransitionLock(async () => {
      throw new Error('commit failed');
    }),
  ).rejects.toThrow('commit failed');
  await service.signOutLocal();
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

test('unknown and mismatched owners never contact the identity server', async () => {
  expect(await service.checkWorkplaceOwner(null)).toBe('owner_unknown');
  expect(await service.checkWorkplaceOwner('another-account')).toBe('account_mismatch');
  expect(auth.getUser).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

test('ownership requires the verified identity and rejects a different enrollment', async () => {
  expect(await service.checkWorkplaceOwner(userId)).toBeNull();
  expect(auth.getUser).toHaveBeenCalledWith('original-token');
  const enrollment = await service.enrollCurrentDevice();
  auth.getUser.mockClear();
  expect(
    await service.checkWorkplaceOwner(userId, {
      ...enrollment,
      userId: 'other' as typeof enrollment.userId,
    }),
  ).toBe('account_mismatch');
  expect(auth.getUser).not.toHaveBeenCalled();
});

test('sign-out and failed sign-up retain the installation key', async () => {
  const key = getInstallationKey();
  await service.enrollCurrentDevice();
  await service.signOutLocal();
  expect(getInstallationKey()).toBe(key);
  expect(getCachedDeviceEnrollment()).toBeNull();
  auth.signUp.mockResolvedValueOnce({ data: {}, error: { message: 'signup failed' } } as never);
  await expect(
    service.signUpWithEmail({ email: 'a@example.test', password: 'password', displayName: 'A' }),
  ).rejects.toThrow('signup failed');
  expect(getInstallationKey()).toBe(key);
});

test('reports a revoked installation when enrollment is rejected', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'INSTALLATION_REVOKED' } });
  await expect(service.enrollCurrentDevice()).rejects.toMatchObject({
    code: 'installation_revoked',
  });
});

test('cloud list checks revocation when its cached enrollment has been removed', async () => {
  const enrollment = await service.enrollCurrentDevice();
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'DEVICE_NOT_ENROLLED' } });
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'INSTALLATION_REVOKED' } });
  await expect(service.listCloudWorkplaces(enrollment)).rejects.toMatchObject({
    code: 'installation_revoked',
  });
  expect(getCachedDeviceEnrollment()).toBeNull();
});

describe('web OAuth callbacks', () => {
  const original = Platform.OS;
  const location = Object.getOwnPropertyDescriptor(window, 'location');
  const history = Object.getOwnPropertyDescriptor(window, 'history');
  const session = { access_token: 'access', refresh_token: 'refresh', user: { id: userId } };
  const setSession = jest.fn().mockResolvedValue({ data: { session } });
  const exchangeCodeForSession = jest.fn();
  const client = new CloudAuthService({
    auth: { getSession: async () => ({ data: { session: null } }), setSession },
  } as unknown as SupabaseClient);

  beforeEach(() => {
    Platform.OS = 'web';
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        href: 'https://example.test/cloud-account?publishWorkplaceId=abc&code=token&sb_flow_id=flow',
      },
    });
    Object.defineProperty(window, 'history', {
      configurable: true,
      value: {
        replaceState: (_state: unknown, _title: string, url: string) => {
          window.location.href = url;
        },
      },
    });
    jest
      .mocked(getOAuthSupabaseClient)
      .mockReturnValue({ auth: { exchangeCodeForSession } } as unknown as SupabaseClient);
  });
  afterEach(() => {
    Platform.OS = original;
    if (location) Object.defineProperty(window, 'location', location);
    else Reflect.deleteProperty(window, 'location');
    if (history) Object.defineProperty(window, 'history', history);
    else Reflect.deleteProperty(window, 'history');
    setWebOAuthFailure(false);
  });

  test.each([false, true])(
    'exchanges once and rejects superseded sign-ins (%s)',
    async superseded => {
      exchangeCodeForSession.mockImplementationOnce(async () => {
        if (superseded) completeAccountTransition(beginAccountTransition());
        return { data: { session } };
      });
      const result = await Promise.all([client.getSession(), client.getSession()]);
      expect(result).toEqual(superseded ? [null, null] : [session, session]);
      expect(setSession).toHaveBeenCalledTimes(superseded ? 0 : 1);
      expect(exchangeCodeForSession).toHaveBeenCalledTimes(1);
      expect(exchangeCodeForSession).toHaveBeenCalledWith('token', { flowId: 'flow' });
      expect(window.location.href).toBe(
        'https://example.test/cloud-account?publishWorkplaceId=abc',
      );
    },
  );

  test.each(['?error=access_denied', '#error_description=private', '?code=expired'])(
    'surfaces failed callback %s and clears the URL',
    async suffix => {
      window.location.href = 'https://example.test/cloud-account' + suffix;
      exchangeCodeForSession.mockResolvedValue({
        data: { session: null },
        error: new Error('private'),
      });
      expect(await client.getSession()).toBeNull();
      expect(getWebOAuthFailure()).toBe(true);
      expect(window.location.href).toBe('https://example.test/cloud-account');
      expect(setSession).not.toHaveBeenCalled();
      expect(exchangeCodeForSession).toHaveBeenCalledTimes(suffix.includes('expired') ? 1 : 0);
    },
  );
  test('leaves password recovery alone', async () => {
    window.location.href = 'https://example.test/reset-password?code=recovery';
    expect(await client.getSession()).toBeNull();
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(window.location.href).toContain('code=recovery');
  });
});

test('confirmed removal signs out only this session and preserves the installation key', async () => {
  const enrollment = await service.enrollCurrentDevice();
  rpc.mockResolvedValueOnce({ data: 'revoked', error: null });
  await expect(service.checkInstallation()).resolves.toBe('signed_out');
  expect(rpc).toHaveBeenLastCalledWith('installation_status', {
    p_user_id: userId,
    p_installation_key: enrollment.installationKey,
  });
  expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(getCachedDeviceEnrollment()).toBeNull();
  expect(getInstallationKey()).toBe(enrollment.installationKey);
});

test('offline and invalid responses never sign out a device', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
  await expect(service.checkInstallation()).rejects.toThrow('offline');
  rpc.mockResolvedValueOnce({ data: 'true', error: null });
  await expect(service.checkInstallation()).rejects.toThrow('Invalid installation status');
  expect(auth.signOut).not.toHaveBeenCalled();
});

test('a delayed revocation cannot sign out a replacement session', async () => {
  rpc.mockImplementationOnce(async () => {
    auth.getSession.mockResolvedValueOnce({
      data: { session: { user: { id: userId }, access_token: 'new' } },
      error: null,
    });
    return { data: 'revoked', error: null };
  });
  await expect(service.checkInstallation()).resolves.toBe('unchanged');
  expect(auth.signOut).not.toHaveBeenCalled();
});

test('concurrent forced and uncached enrollment share failure and retry cleanly', async () => {
  rpc.mockRejectedValueOnce(new Error('offline'));
  const results = await Promise.allSettled([
    service.enrollCurrentDevice(),
    service.resolveEnrollment(),
  ]);
  expect(results.map(result => result.status)).toEqual(['rejected', 'rejected']);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(getCachedDeviceEnrollment()).toBeNull();
  const [first, second] = await Promise.all([
    service.resolveEnrollment(),
    service.enrollCurrentDevice(),
  ]);
  expect(first).toEqual(second);
  expect(rpc).toHaveBeenCalledTimes(2);
});

test.each(['transition', 'installation', 'session'])(
  'a delayed enrollment cannot replace a newer %s',
  async change => {
    let release!: () => void;
    const wait = new Promise<void>(resolve => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>(resolve => {
      started = resolve;
    });
    rpc.mockImplementationOnce(async (_, args) => {
      started();
      await wait;
      return {
        data: {
          userId,
          deviceId: deviceIds[1],
          installationKey: args?.p_installation_key,
          platform: 'ios',
        },
        error: null,
      };
    });
    const old = service.enrollCurrentDevice();
    await ready;
    const original = auth.getSession.getMockImplementation()!;
    try {
      if (change === 'transition') completeAccountTransition(beginAccountTransition());
      if (change === 'installation') clearCloudSyncIdentity();
      if (change === 'session')
        auth.getSession.mockResolvedValue({
          data: { session: { user: { id: userId }, access_token: 'replacement' } },
          error: null,
        });
      const fresh = await service.enrollCurrentDevice();
      release();
      await expect(old).rejects.toThrow('Account changed');
      expect(getCachedDeviceEnrollment()).toEqual(fresh);
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally {
      release();
      auth.getSession.mockImplementation(original);
    }
  },
);
