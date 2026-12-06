import {
  parseDeviceEnrollmentResponse,
  parseOwnedWorkplacesResponse,
  parsePushActionsResponse,
  parseSupabaseConfig,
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
test('validates configuration and skips additive response fields', () => {
  expect(
    parseOwnedWorkplacesResponse({
      workplaces: [],
      unexpected: true,
    }).workplaces,
  ).toEqual([]);
  expect(
    parseOwnedWorkplacesResponse({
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
  expect(parseOwnedWorkplacesResponse({ workplaces: [] }).workplaces).toEqual([]);
  expect(parseSupabaseConfig({ url: '', anonKey: '' })).toBeNull();
  expect(parseSupabaseConfig({ url: 'https://example.test', anonKey: 'public' })).toEqual({
    url: 'https://example.test',
    anonKey: 'public',
  });
});

test('decodes only the fields for the server push result status', () => {
  const actionId = '11111111-1111-4111-8111-111111111112';
  const rejected = {
    actionId,
    status: 'rejected_dependency',
    missingDependency: 'account:missing',
    errorCode: 'MISSING_DEPENDENCY',
    errorMessage: 'Missing account',
  };
  const applied = {
    actionId,
    status: 'applied',
    serverSeq: 4,
    serverAcceptedAt: 110,
    actingUserId: userId,
    newRevisions: { 'journal:canonical': 2 },
    acceptedAuditIds: [],
    occurrenceResolutions: [
      {
        plannedPaymentId: 'plan',
        occurrenceDayMs: 100,
        proposedJournalId: 'legacy',
        canonicalJournalId: 'canonical',
      },
    ],
  };
  expect(parsePushActionsResponse({ workplaceId, results: [rejected] }).results).toEqual([
    rejected,
  ]);
  expect(parsePushActionsResponse({ workplaceId, results: [applied] }).results).toEqual([applied]);
  expect(() =>
    parsePushActionsResponse({
      workplaceId,
      results: [{ ...applied, occurrenceResolutions: undefined }],
    }),
  ).toThrow();
});
