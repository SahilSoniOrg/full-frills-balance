import type { SupabaseClient } from '@supabase/supabase-js';
import { asWorkplaceId } from '@/src/types/ids';
import { CloudAuthService } from '../CloudAuthService';
import { clearCloudSyncIdentity, getCachedDeviceEnrollment } from '../deviceEnrollmentStore';

const userId = '11111111-1111-4111-8111-111111111111';
const incarnationId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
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
    if (method === 'list_cloud_workplaces') {
      return {
        data: {
          workplaces: [
            {
              workplaceId,
              incarnationId,
              name: 'Personal',
              icon: 'briefcase',
              defaultCurrencyCode: 'INR',
              updatedAt: 1796295000000,
              currentCheckpoint: 1,
              publishedAt: 1796295000000,
              lifecycleStatus: 'active',
            },
            {
              workplaceId: '55555555-5555-4555-8555-555555555555',
              incarnationId,
              name: 'Archived books',
              icon: 'briefcase',
              defaultCurrencyCode: 'INR',
              updatedAt: 1796294000000,
              currentCheckpoint: 2,
              publishedAt: 1796294000000,
              lifecycleStatus: 'deletion_pending',
              deletionRequestedAt: 1796295000000,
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

test('enrollment retries preserve the device id; a different installation receives a different device', async () => {
  const first = await service.enrollCurrentDevice();
  const retry = await service.enrollCurrentDevice();
  expect(first.isNew).toBe(true);
  expect(retry.isNew).toBe(false);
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
  await service.signUpWithEmail({ email: 'a@example.test', password: 'password' });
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
  expect(auth.getSession).toHaveBeenCalledTimes(1);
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

test('maps cross-user and foreign-device errors at the boundary', async () => {
  const enrollment = await service.enrollCurrentDevice();

  rpc.mockResolvedValueOnce({ data: null, error: { message: 'WORKPLACE_ACCESS_DENIED' } });
  await expect(service.listCloudWorkplaces(enrollment)).rejects.toMatchObject({
    name: 'SyncError',
    code: 'access_denied',
  });

  rpc.mockResolvedValueOnce({ data: null, error: { message: 'DEVICE_NOT_ENROLLED' } });
  await expect(service.listCloudWorkplaces(enrollment)).rejects.toMatchObject({
    name: 'SyncError',
    code: 'device_not_enrolled',
  });
});
