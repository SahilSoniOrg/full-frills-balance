import type { SyncAccountMatcherPayload } from '@/src/services/sync/accountSyncPayload';
import type { SyncHardDeleteTombstone } from '@/src/services/sync/outboxContracts';

export interface SyncAccountMatcherUpsertPayload {
  accountMatcher: SyncAccountMatcherPayload;
}

export interface SyncAccountMatcherDeletePayload {
  tombstone: SyncHardDeleteTombstone;
}
