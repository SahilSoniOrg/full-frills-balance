import {
  formatRecordKey,
  parseRecordKey,
  parseSyncActionId,
  splitRecordKey,
  SYNC_RECORD_ENTITY_TYPES,
} from '@/src/domain/sync/keys';
import { isSyncPausedReason } from '@/src/domain/sync/outboxState';

describe('sync record keys and outbox state', () => {
  it('accepts exactly the 12 aggregate record types and preserves colon-bearing ids', () => {
    expect(SYNC_RECORD_ENTITY_TYPES).toHaveLength(12);
    expect(SYNC_RECORD_ENTITY_TYPES).not.toContain('inbox_record');
    const key = formatRecordKey('account', 'system:opening');
    expect(splitRecordKey(key)).toEqual({ entityType: 'account', entityId: 'system:opening' });
    expect(parseRecordKey(key)).toBe(key);
    expect(() => parseRecordKey('audit:event')).toThrow();
    expect(() => parseRecordKey('account:')).toThrow();
    expect(() => parseRecordKey('inbox_record:inbox-1')).toThrow();
  });

  it('validates action ids and paused reasons', () => {
    expect(parseSyncActionId('018f7c20-0001-7000-8000-000000000001')).toBe(
      '018f7c20-0001-7000-8000-000000000001',
    );
    expect(() => parseSyncActionId('not-a-uuid')).toThrow();
    expect(isSyncPausedReason('auth_required')).toBe(true);
    expect(isSyncPausedReason('installation_revoked')).toBe(true);
    expect(isSyncPausedReason('deletion_pending')).toBe(true);
    expect(isSyncPausedReason('cloud_expired')).toBe(true);
    expect(isSyncPausedReason('invalid')).toBe(false);
    expect(isSyncPausedReason(null)).toBe(false);
  });
});
