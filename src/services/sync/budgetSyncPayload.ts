import type {
  SyncBudgetPayload,
  SyncBudgetScopePayload,
} from '@/src/services/sync/accountSyncPayload';
import type { SyncHardDeleteTombstone } from '@/src/services/sync/outboxContracts';

export interface SyncBudgetUpsertPayload {
  budget: SyncBudgetPayload;
  budgetScopes: SyncBudgetScopePayload[];
}

export interface SyncBudgetDeletePayload {
  tombstone: SyncHardDeleteTombstone;
  budget: SyncBudgetPayload;
  budgetScopes: SyncBudgetScopePayload[];
}
