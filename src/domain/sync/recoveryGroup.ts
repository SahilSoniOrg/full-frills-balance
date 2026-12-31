import type { SyncOutboxActionRecord } from './outboxState';

// Activity describes the entire original action. Never submit it with a subset of edits.
export function hasRecoveryActivity(action: SyncOutboxActionRecord | undefined) {
  return (
    action?.lastErrorCode === 'returning_device' &&
    action.writes.some(write => write.recordKey.startsWith('audit_log:'))
  );
}
