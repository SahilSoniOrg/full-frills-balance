import {
  parseCloudIdentityResponse,
  parseDeviceEnrollmentResponse,
  parseOwnedWorkplacesResponse,
  parseSupabaseConfig,
  parseWorkplaceAccessAuthorizationResponse,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
} from '../contracts';

const userId = '11111111-1111-4111-8111-111111111111';
const deviceId = '22222222-2222-4222-8222-222222222222';
const installationKey = '33333333-3333-4333-8333-333333333333';
const workplaceId = '44444444-4444-4444-8444-444444444444';

test('validates identity and device boundaries', () => {
  expect(parseCloudIdentityResponse({ userId })).toEqual({ userId });
  expect(() => parseCloudIdentityResponse({ userId: 'invalid' })).toThrow();
  expect(() => parseCloudIdentityResponse({ userId, extra: true })).toThrow(
    SyncContractValidationError,
  );
  expect(
    parseDeviceEnrollmentResponse({
      userId,
      deviceId,
      installationKey,
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    }).deviceId,
  ).toBe(deviceId);
  expect(() =>
    parseDeviceEnrollmentResponse({
      userId,
      deviceId,
      installationKey,
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
      rawBody: 'leak',
    }),
  ).toThrow(SyncContractValidationError);
  expect(() =>
    parseDeviceEnrollmentResponse({
      userId,
      deviceId: userId,
      installationKey,
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    }),
  ).toThrow();
});
test('rejects unsupported contracts, unknown fields, and invalid configuration', () => {
  expect(() =>
    parseOwnedWorkplacesResponse({ contractVersion: 'v2', workplaces: [], futureField: 1 }),
  ).toThrow(SyncContractVersionUnsupportedError);
  expect(() =>
    parseOwnedWorkplacesResponse({
      contractVersion: 'workplace-sync.v1',
      workplaces: [],
      unexpected: true,
    }),
  ).toThrow(SyncContractValidationError);
  expect(() =>
    parseOwnedWorkplacesResponse({
      contractVersion: 'workplace-sync.v1',
      workplaces: [
        {
          workplaceId,
          name: 'Personal',
          icon: 'briefcase',
          defaultCurrencyCode: 'INR',
          updatedAt: 100,
          currentCheckpoint: 1,
          publishedAt: 100,
          _status: 'synced',
        },
      ],
    }),
  ).toThrow(SyncContractValidationError);
  expect(
    parseOwnedWorkplacesResponse({ contractVersion: 'workplace-sync.v1', workplaces: [] })
      .workplaces,
  ).toEqual([]);
  expect(
    parseWorkplaceAccessAuthorizationResponse({
      contractVersion: 'workplace-sync.v1',
      workplaceId,
      actingUserId: userId,
      originDeviceId: deviceId,
      role: 'owner',
    }),
  ).toEqual({
    contractVersion: 'workplace-sync.v1',
    workplaceId,
    actingUserId: userId,
    originDeviceId: deviceId,
    role: 'owner',
  });
  expect(() =>
    parseWorkplaceAccessAuthorizationResponse({
      contractVersion: 'workplace-sync.v2',
      workplaceId,
      actingUserId: userId,
      originDeviceId: deviceId,
      role: 'owner',
    }),
  ).toThrow(SyncContractVersionUnsupportedError);
  expect(() =>
    parseWorkplaceAccessAuthorizationResponse({
      contractVersion: 'workplace-sync.v1',
      workplaceId,
      actingUserId: userId,
      originDeviceId: deviceId,
      role: 'member',
    }),
  ).toThrow(SyncContractValidationError);
  expect(() =>
    parseWorkplaceAccessAuthorizationResponse({
      contractVersion: 'workplace-sync.v1',
      workplaceId,
      actingUserId: userId,
      originDeviceId: userId,
      role: 'owner',
    }),
  ).toThrow(SyncContractValidationError);
  expect(() =>
    parseWorkplaceAccessAuthorizationResponse({
      contractVersion: 'workplace-sync.v1',
      workplaceId,
      actingUserId: userId,
      originDeviceId: deviceId,
      role: 'owner',
      extraField: true,
    }),
  ).toThrow(SyncContractValidationError);
  expect(parseSupabaseConfig({ url: '', anonKey: '' })).toBeNull();
  expect(parseSupabaseConfig({ url: 'https://example.test', anonKey: 'public' })).toEqual({
    url: 'https://example.test',
    anonKey: 'public',
    appEnv: 'development',
  });
});
