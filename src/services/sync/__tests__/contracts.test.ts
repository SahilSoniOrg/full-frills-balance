import {
  parseDeviceEnrollmentResponse,
  parseGetWorkplaceAuditPageResponse,
  parseGetWorkplaceSnapshotResponse,
  parseCloudWorkplacesResponse,
  parsePublishWorkplaceResponse,
  parsePullChangesResponse,
  parsePushActionsResponse,
  parseRequestWorkplaceDeletionResponse,
  parseRestoreWorkplaceResponse,
  parseSupabaseConfig,
  parseWorkplaceLifecycleStatusResponse,
} from '../contracts';

const userId = '11111111-1111-4111-8111-111111111111';
const deviceId = '22222222-2222-4222-8222-222222222222';
const workplaceId = '44444444-4444-4444-8444-444444444444';
const incarnationId = '66666666-6666-4666-8666-666666666666';
const actionId = '55555555-5555-4555-8555-555555555555';
const publishedAt = 1_800_000_000_000;

const workplacePayload = {
  id: workplaceId,
  name: 'Personal',
  icon: 'briefcase',
  defaultCurrencyCode: 'INR',
  createdAt: publishedAt,
  updatedAt: publishedAt,
};

const auditPayload = {
  entityType: 'workplace',
  entityId: workplaceId,
  action: 'UPDATE',
  changes: JSON.stringify({
    before: { rawSmsBody: 'private', emailBody: 'private', name: 'Old' },
    after: { name: 'Personal' },
    importSource: 'email',
  }),
  timestamp: publishedAt,
  createdAt: publishedAt,
  source: null,
  eventType: 'workplace.updated',
  correlationId: null,
};

test('parses auth and device enrollment RPCs without assuming an installation key is a UUID', () => {
  expect(
    parseDeviceEnrollmentResponse({
      userId,
      deviceId,
      installationKey: 'installation-key-v1',
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    }),
  ).toEqual({
    userId,
    deviceId,
    installationKey: 'installation-key-v1',
    platform: 'ios',
    enrolledAt: '2026-12-01T00:00:00Z',
    isNew: false,
  });
  expect(() =>
    parseDeviceEnrollmentResponse({
      userId,
      deviceId: userId,
      installationKey: 'key',
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    }),
  ).toThrow();
});

test('parses owned workplace and Supabase configuration responses', () => {
  expect(
    parseCloudWorkplacesResponse({
      workplaces: [
        {
          workplaceId,
          incarnationId,
          name: 'Personal',
          icon: 'briefcase',
          defaultCurrencyCode: 'INR',
          updatedAt: 2,
          currentCheckpoint: 1,
          publishedAt,
          lifecycleStatus: 'active',
          additiveServerField: true,
        },
      ],
    }).workplaces[0],
  ).toEqual({
    workplaceId,
    incarnationId,
    name: 'Personal',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
    updatedAt: 2,
    currentCheckpoint: 1,
    publishedAt,
    lifecycleStatus: 'active',
  });
  expect(parseCloudWorkplacesResponse({ workplaces: [] }).workplaces).toEqual([]);
  expect(parseSupabaseConfig({ url: '', anonKey: '' })).toBeNull();
  expect(parseSupabaseConfig({ url: 'https://example.test', anonKey: 'public' })).toEqual({
    url: 'https://example.test',
    anonKey: 'public',
  });
});

test('matches publish_workplace RPC result fields', () => {
  expect(
    parsePublishWorkplaceResponse({
      workplaceId,
      incarnationId,
      ownerUserId: userId,
      publishedByDeviceId: deviceId,
      serverAcceptedAt: publishedAt,
      currentCheckpoint: 1,
      recordCount: 3,
      auditCount: 2,
      alreadyPublished: false,
    }),
  ).toMatchObject({ currentCheckpoint: 1, alreadyPublished: false });
  expect(
    parsePublishWorkplaceResponse({
      workplaceId,
      incarnationId,
      ownerUserId: userId,
      publishedByDeviceId: deviceId,
      serverAcceptedAt: publishedAt,
      currentCheckpoint: 4,
      recordCount: 3,
      auditCount: 2,
      alreadyPublished: true,
    }).currentCheckpoint,
  ).toBe(4);
});

test('parses snapshot pages as ordered aggregate records and audit pages with opaque payloads', () => {
  const snapshot = parseGetWorkplaceSnapshotResponse({
    workplaceId,
    incarnationId,
    checkpoint: 1,
    records: [
      {
        recordKey: `workplace:${workplaceId}`,
        revision: 1,
        serverSeq: 1,
        deleted: false,
        payload: workplacePayload,
      },
    ],
    hasMore: false,
    nextAfterKey: null,
  });
  expect(snapshot.records[0]).toMatchObject({
    entityType: 'workplace',
    recordKey: `workplace:${workplaceId}`,
    payload: workplacePayload,
  });
  expect(() =>
    parseGetWorkplaceSnapshotResponse({
      workplaceId,
      incarnationId,
      checkpoint: 1,
      records: [],
      hasMore: true,
      nextAfterKey: null,
    }),
  ).toThrow();

  const auditPage = parseGetWorkplaceAuditPageResponse({
    workplaceId,
    incarnationId,
    checkpoint: 1,
    auditEvents: [
      {
        id: 'audit-1',
        serverSeq: 1,
        actingUserId: userId,
        originDeviceId: deviceId,
        serverAcceptedAt: publishedAt,
        payload: auditPayload,
      },
    ],
    hasMore: false,
    nextAfterSeq: 1,
    nextAfterId: 'audit-1',
  });
  expect(auditPage.auditEvents[0]?.payload.changes).not.toContain('private');
  expect(JSON.parse(auditPage.auditEvents[0]?.payload.changes ?? '{}')).toEqual({
    before: { name: 'Old' },
    after: { name: 'Personal' },
    importSource: null,
  });
});

test('parses push and pull action wire shapes from the SQL contract', () => {
  const conflict = {
    recordKey: `workplace:${workplaceId}`,
    conflictReason: 'revision_mismatch',
    proposedBaseRevision: 1,
    acceptedRevision: 2,
    acceptedSeq: 2,
    acceptedAt: publishedAt,
    acceptedByDeviceId: deviceId,
    observedAtSeq: 2,
    acceptedDeleted: false,
    acceptedPayload: workplacePayload,
  };
  const applied = {
    actionId,
    status: 'applied',
    serverSeq: 2,
    serverAcceptedAt: publishedAt,
    actingUserId: userId,
    newRevisions: { [`workplace:${workplaceId}`]: 2 },
    acceptedAuditIds: ['audit-1'],
  };
  expect(parsePushActionsResponse({ workplaceId, results: [applied] }).results[0]).toMatchObject({
    status: 'applied',
    serverSeq: 2,
  });
  const conflictResult = parsePushActionsResponse({
    workplaceId,
    results: [{ actionId, status: 'conflict', conflicts: [conflict] }],
  }).results[0];
  expect(conflictResult).toMatchObject({
    status: 'conflict',
    conflicts: [{ recordKey: `workplace:${workplaceId}` }],
  });
  expect(conflictResult).not.toHaveProperty('conflict');
  expect(
    parsePushActionsResponse({
      workplaceId,
      results: [
        {
          actionId,
          status: 'rejected_dependency',
          missingDependency: `account:${workplaceId}`,
          errorCode: 'MISSING_DEPENDENCY',
          errorMessage: 'Missing dependency',
        },
      ],
    }).results[0],
  ).toMatchObject({ status: 'rejected_dependency', missingDependency: `account:${workplaceId}` });
  expect(
    parsePushActionsResponse({
      workplaceId,
      results: [{ ...applied, status: 'duplicate_idempotent' }],
    }).results[0]?.status,
  ).toBe('duplicate_idempotent');
  const duplicateConflictResult = parsePushActionsResponse({
    workplaceId,
    results: [{ actionId, status: 'duplicate_idempotent', conflicts: [conflict] }],
  }).results[0];
  expect(duplicateConflictResult?.status).toBe('duplicate_idempotent');
  expect(duplicateConflictResult).not.toHaveProperty('conflict');

  const pull = parsePullChangesResponse({
    workplaceId,
    incarnationId,
    checkpoint: 2,
    hasMore: false,
    entries: [
      {
        serverSeq: 2,
        actionId,
        actingUserId: userId,
        originDeviceId: deviceId,
        clientEditedAt: publishedAt,
        serverAcceptedAt: publishedAt,
        writes: [
          {
            recordKey: `workplace:${workplaceId}`,
            revision: 2,
            deleted: false,
            payload: workplacePayload,
          },
          {
            recordKey: `account_matcher:${workplaceId}`,
            revision: 3,
            deleted: true,
            payload: null,
          },
        ],
        auditEvents: [
          {
            id: 'audit-1',
            actingUserId: userId,
            originDeviceId: deviceId,
            serverAcceptedAt: publishedAt,
            payload: auditPayload,
          },
        ],
      },
    ],
  });
  expect(pull).not.toHaveProperty('latestSeq');
  expect(pull.entries[0]?.writes[0]?.recordKey).toBe(`workplace:${workplaceId}`);
  expect(pull.entries[0]?.writes[1]).toEqual({
    recordKey: `account_matcher:${workplaceId}`,
    revision: 3,
    deleted: true,
    payload: null,
  });
  expect(pull.entries[0]?.auditEvents[0]?.id).toBe('audit-1');
  expect(() =>
    parsePullChangesResponse({
      workplaceId,
      incarnationId,
      checkpoint: 2,
      hasMore: true,
      entries: [],
    }),
  ).toThrow();
});

test('parses workplace lifecycle responses', () => {
  expect(
    parseRequestWorkplaceDeletionResponse({
      workplaceId,
      incarnationId,
      lifecycleStatus: 'deletion_pending',
      deletionRequestedAt: 10,
      deletionExpiresAt: 20,
      alreadyPending: false,
    }).alreadyPending,
  ).toBe(false);
  expect(
    parseCloudWorkplacesResponse({
      workplaces: [
        {
          workplaceId,
          incarnationId,
          name: 'Personal',
          icon: 'briefcase',
          defaultCurrencyCode: 'INR',
          updatedAt: 20,
          currentCheckpoint: 1,
          publishedAt,
          lifecycleStatus: 'deletion_pending',
          deletionRequestedAt: 10,
          deletionExpiresAt: 30,
          canRestore: true,
        },
      ],
    }).workplaces[0],
  ).toMatchObject({ lifecycleStatus: 'deletion_pending', canRestore: true });
  expect(
    parseRestoreWorkplaceResponse({
      workplaceId,
      incarnationId,
      lifecycleStatus: 'active',
      restored: true,
      alreadyActive: false,
    }).restored,
  ).toBe(true);
  expect(
    parseWorkplaceLifecycleStatusResponse({
      workplaceId,
      incarnationId: null,
      lifecycleStatus: 'not_found',
      deletionRequestedAt: null,
      deletionExpiresAt: null,
      canRestore: false,
    }).lifecycleStatus,
  ).toBe('not_found');
});
