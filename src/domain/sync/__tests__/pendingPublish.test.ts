import { parsePendingPublishSnapshot } from '../pendingPublish';

const snapshot = {
  workplaceId: '44444444-4444-4444-8444-444444444444',
  incarnationId: '66666666-6666-4666-8666-666666666666',
  userId: '11111111-1111-4111-8111-111111111111',
  deviceId: '22222222-2222-4222-8222-222222222222',
  maxIncludedOutboxSeq: 12,
  records: [],
  auditEvents: [],
};

test('rejects a missing prior revision baseline', () => {
  expect(() => parsePendingPublishSnapshot(JSON.stringify(snapshot))).toThrow();
});

test('preserves an explicitly captured empty prior revision baseline', () => {
  expect(
    parsePendingPublishSnapshot(JSON.stringify({ ...snapshot, priorEntityRevisions: {} })),
  ).toHaveProperty('priorEntityRevisions', {});
});

test('rejects a present but invalid prior revision baseline', () => {
  expect(() =>
    parsePendingPublishSnapshot(JSON.stringify({ ...snapshot, priorEntityRevisions: null })),
  ).toThrow();
});
