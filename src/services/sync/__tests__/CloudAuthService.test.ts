import type { SupabaseClient } from '@supabase/supabase-js';
import { CloudAuthService } from '../CloudAuthService';
import { clearCloudSyncIdentity, getCachedDeviceEnrollment } from '../deviceEnrollmentStore';
import { SyncAccessDeniedError, SyncContractVersionUnsupportedError } from '../contracts';

const userId = '11111111-1111-4111-8111-111111111111';
const workplaceId = '44444444-4444-4444-8444-444444444444';
const deviceIds = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const enrollmentByKey = new Map<string, string>();
const rpc = jest.fn(
  async (
    method: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }> => {
    if (method === 'resolve_current_user') return { data: { userId }, error: null };
    if (method === 'enroll_device') {
      const key = String(args?.p_installation_key);
      let deviceId = enrollmentByKey.get(key);
      const isNew = !deviceId;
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
          enrolledAt: '2026-12-01T00:00:00Z',
          isNew,
        },
        error: null,
      };
    }
    if (method === 'list_owned_workplaces') {
      return {
        data: {
          contractVersion: 'workplace-sync.v1',
          workplaces: [
            {
              workplaceId,
              name: 'Personal',
              icon: 'briefcase',
              defaultCurrencyCode: 'INR',
              updatedAt: 1796295000000,
              currentCheckpoint: 1,
              publishedAt: 1796295000000,
            },
          ],
        },
        error: null,
      };
    }
    return { data: { contractVersion: 'workplace-sync.v1', workplaces: [] }, error: null };
  },
);
const auth = {
  getSession: jest.fn(async () => ({
    data: { session: { user: { id: 'auth-id' } } },
    error: null,
  })),
  signUp: jest.fn(async () => ({ data: {}, error: null })),
  signInWithPassword: jest.fn(async () => ({ data: {}, error: null })),
  signOut: jest.fn(async () => ({ error: null })),
};
const service = new CloudAuthService({ auth, rpc } as unknown as SupabaseClient);

beforeEach(() => {
  clearCloudSyncIdentity();
  enrollmentByKey.clear();
  jest.clearAllMocks();
});

test('identity and enrollment retries preserve IDs; a different installation receives a different device', async () => {
  expect(await service.ensureUserIdentity()).toEqual(await service.ensureUserIdentity());
  const first = await service.enrollCurrentDevice();
  const retry = await service.enrollCurrentDevice();
  expect(retry.deviceId).toBe(first.deviceId);
  expect(retry.installationKey).toBe(first.installationKey);
  clearCloudSyncIdentity();
  const second = await service.enrollCurrentDevice();
  expect(second.installationKey).not.toBe(first.installationKey);
  expect(second.deviceId).not.toBe(first.deviceId);
});

test('authentication and enrollment only call identity and enrollment APIs', async () => {
  await service.signUpWithEmail({ email: 'a@example.test', password: 'password' });
  await service.signInWithEmail({ email: 'a@example.test', password: 'password' });
  await service.enrollCurrentDevice();
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['enroll_device']);
});

test('lists owned workplaces with contract version and enrolled device ID', async () => {
  const result = await service.listOwnedCloudWorkplaces();
  expect(result.workplaces).toHaveLength(1);
  expect(result.workplaces[0].workplaceId).toBe(workplaceId);
  expect(rpc).toHaveBeenLastCalledWith(
    'list_owned_workplaces',
    expect.objectContaining({
      p_contract_version: 'workplace-sync.v1',
      p_origin_device_id: deviceIds[0],
    }),
  );
});

test('clears cached device enrollment on sign-in switch and sign-out even if remote sign-out fails', async () => {
  await service.enrollCurrentDevice();
  expect(getCachedDeviceEnrollment()).not.toBeNull();
  auth.signOut.mockResolvedValueOnce({ error: { message: 'network' } } as never);
  await expect(service.signOut()).rejects.toThrow('network');
  expect(getCachedDeviceEnrollment()).toBeNull();

  await service.enrollCurrentDevice();
  expect(getCachedDeviceEnrollment()).not.toBeNull();
  await service.signInWithEmail({ email: 'b@example.test', password: 'password' });
  expect(getCachedDeviceEnrollment()).toBeNull();
});

test('maps server authorization errors at the boundary', async () => {
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'WORKPLACE_ACCESS_DENIED' } });
  await expect(service.ensureUserIdentity()).rejects.toBeInstanceOf(SyncAccessDeniedError);
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'CONTRACT_VERSION_UNSUPPORTED' } });
  await expect(service.ensureUserIdentity()).rejects.toBeInstanceOf(
    SyncContractVersionUnsupportedError,
  );
});
