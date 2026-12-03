import {
  parseCloudIdentityResponse,
  parseDeviceEnrollmentResponse,
  parseOwnedWorkplacesResponse,
  parseSupabaseConfig,
  SyncContractVersionUnsupportedError,
} from '../contracts';

const userId = '11111111-1111-4111-8111-111111111111';
const deviceId = '22222222-2222-4222-8222-222222222222';
const installationKey = '33333333-3333-4333-8333-333333333333';

test('validates identity and device boundaries', () => {
  expect(parseCloudIdentityResponse({ userId })).toEqual({ userId });
  expect(() => parseCloudIdentityResponse({ userId: 'invalid' })).toThrow();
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
      deviceId: userId,
      installationKey,
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    }),
  ).toThrow();
});
test('rejects unsupported contracts and invalid configuration', () => {
  expect(() => parseOwnedWorkplacesResponse({ contractVersion: 'v2', workplaces: [] })).toThrow(
    SyncContractVersionUnsupportedError,
  );
  expect(
    parseOwnedWorkplacesResponse({ contractVersion: 'workplace-sync.v1', workplaces: [] })
      .workplaces,
  ).toEqual([]);
  expect(parseSupabaseConfig({ url: '', anonKey: '' })).toBeNull();
  expect(parseSupabaseConfig({ url: 'https://example.test', anonKey: 'public' })).toEqual({
    url: 'https://example.test',
    anonKey: 'public',
    appEnv: 'development',
  });
});
