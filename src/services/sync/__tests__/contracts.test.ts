import {
  parseDeviceEnrollmentResponse,
  parseOwnedWorkplacesResponse,
  parseSupabaseConfig,
  SyncContractVersionUnsupportedError,
} from '../contracts';

const userId = '11111111-1111-4111-8111-111111111111';
const deviceId = '22222222-2222-4222-8222-222222222222';
const installationKey = '33333333-3333-4333-8333-333333333333';
const workplaceId = '44444444-4444-4444-8444-444444444444';

test('validates device boundaries', () => {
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
  expect(
    parseDeviceEnrollmentResponse({
      userId,
      deviceId,
      installationKey,
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
      rawBody: 'leak',
    }),
  ).toEqual({
    userId,
    deviceId,
    installationKey,
    platform: 'ios',
    enrolledAt: '2026-12-01T00:00:00Z',
    isNew: false,
  });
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
test('rejects unsupported contracts and invalid configuration; skips additive fields', () => {
  expect(() =>
    parseOwnedWorkplacesResponse({ contractVersion: 'v2', workplaces: [], futureField: 1 }),
  ).toThrow(SyncContractVersionUnsupportedError);
  expect(
    parseOwnedWorkplacesResponse({
      contractVersion: 'workplace-sync.v1',
      workplaces: [],
      unexpected: true,
    }).workplaces,
  ).toEqual([]);
  expect(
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
    }).workplaces,
  ).toEqual([
    {
      workplaceId,
      name: 'Personal',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      updatedAt: 100,
      currentCheckpoint: 1,
      publishedAt: 100,
    },
  ]);
  expect(
    parseOwnedWorkplacesResponse({ contractVersion: 'workplace-sync.v1', workplaces: [] })
      .workplaces,
  ).toEqual([]);
  expect(parseSupabaseConfig({ url: '', anonKey: '' })).toBeNull();
  expect(parseSupabaseConfig({ url: 'https://example.test', anonKey: 'public' })).toEqual({
    url: 'https://example.test',
    anonKey: 'public',
  });
});
