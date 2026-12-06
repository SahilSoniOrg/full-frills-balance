import {
  formatSyncAggregateKey,
  splitSyncAggregateKey,
  parseSyncActionKind,
  parseSyncOutboxActionStatus,
  parseSyncMode,
  parseSyncActionId,
  parseSyncAggregateKey,
  parseSyncBaseRevisions,
  parseSyncCheckpoint,
  parseSyncHardDeleteTombstone,
} from '../outboxContracts';

describe('sync outbox boundary contracts', () => {
  it('validates action IDs and aggregate keys, including system IDs', () => {
    expect(parseSyncActionId('018f7c20-0001-7000-8000-000000000001')).toBe(
      '018f7c20-0001-7000-8000-000000000001',
    );
    expect(() => parseSyncActionId('not-a-uuid')).toThrow();
    expect(parseSyncAggregateKey('account:workplace:system:opening')).toBe(
      'account:workplace:system:opening',
    );
    expect(() => parseSyncAggregateKey('unknown:1')).toThrow();
    expect(() => parseSyncAggregateKey('account:')).toThrow();
  });

  it('validates action metadata and round-trips aggregate IDs containing colons', () => {
    const key = formatSyncAggregateKey('account', 'system:opening');
    expect(splitSyncAggregateKey(key)).toEqual({
      entityType: 'account',
      entityId: 'system:opening',
    });
    expect(parseSyncActionKind('budget.delete')).toBe('budget.delete');
    expect(parseSyncOutboxActionStatus('held')).toBe('held');
    expect(parseSyncMode('off')).toBe('off');
    expect(() => parseSyncActionKind('invalid')).toThrow();
    expect(() => parseSyncOutboxActionStatus('invalid')).toThrow();
    expect(() => parseSyncMode('invalid')).toThrow();
  });

  it('keeps checkpoints and positive entity revisions distinct', () => {
    expect(parseSyncCheckpoint(0)).toBe(0);
    expect(parseSyncBaseRevisions({ 'account:a': null, 'journal:j': 1 })).toEqual({
      'account:a': null,
      'journal:j': 1,
    });
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseSyncCheckpoint(value)).toThrow();
    }
    for (const value of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseSyncBaseRevisions({ 'account:a': value })).toThrow();
    }
  });

  it.each([
    ['budget.delete', 'budget'],
    ['account_matcher.delete', 'account_matcher'],
  ] as const)('validates %s tombstones', (kind, entityType) => {
    const tombstone = { entityType, entityId: 'id', workplaceId: 'workplace', deletedAt: 1 };
    expect(parseSyncHardDeleteTombstone(kind, tombstone)).toEqual(tombstone);
    expect(() =>
      parseSyncHardDeleteTombstone(kind, { ...tombstone, entityType: 'other' }),
    ).toThrow();
    expect(() => parseSyncHardDeleteTombstone(kind, { ...tombstone, workplaceId: '' })).toThrow();
    expect(() => parseSyncHardDeleteTombstone(kind, { ...tombstone, deletedAt: -1 })).toThrow();
    expect(parseSyncHardDeleteTombstone(kind, { ...tombstone, rawBody: 'leak' })).toEqual(
      tombstone,
    );
  });
});
