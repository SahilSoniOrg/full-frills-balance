import {
  formatRecordKey,
  parseRecordKey,
  parseSyncActionId,
  splitRecordKey,
  SYNC_RECORD_ENTITY_TYPES,
} from '@/src/domain/sync/keys';
import {
  parseSyncCheckpoint,
  parseSyncMode,
  parseSyncOutboxActionStatus,
} from '@/src/domain/sync/outboxState';

describe('sync record keys and outbox state', () => {
  it('accepts exactly the 11 aggregate record types and preserves colon-bearing ids', () => {
    expect(SYNC_RECORD_ENTITY_TYPES).toHaveLength(11);
    expect(SYNC_RECORD_ENTITY_TYPES).not.toContain('inbox_record');
    const key = formatRecordKey('account', 'system:opening');
    expect(splitRecordKey(key)).toEqual({ entityType: 'account', entityId: 'system:opening' });
    expect(parseRecordKey(key)).toBe(key);
    expect(() => parseRecordKey('audit:event')).toThrow();
    expect(() => parseRecordKey('account:')).toThrow();
    expect(() => parseRecordKey('inbox_record:inbox-1')).toThrow();
  });

  it('validates action ids, modes, statuses, and checkpoints', () => {
    expect(parseSyncActionId('018f7c20-0001-7000-8000-000000000001')).toBe(
      '018f7c20-0001-7000-8000-000000000001',
    );
    expect(() => parseSyncActionId('not-a-uuid')).toThrow();
    expect(parseSyncOutboxActionStatus('pending')).toBe('pending');
    expect(() => parseSyncOutboxActionStatus('held')).toThrow();
    expect(parseSyncMode('off')).toBe('off');
    expect(parseSyncCheckpoint(0)).toBe(0);
    expect(() => parseSyncOutboxActionStatus('invalid')).toThrow();
    expect(() => parseSyncMode('invalid')).toThrow();
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseSyncCheckpoint(value)).toThrow();
    }
  });
});
