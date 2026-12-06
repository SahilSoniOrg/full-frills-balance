import type Account from '@/src/data/models/Account';
import type AccountMetadata from '@/src/data/models/AccountMetadata';
import type Budget from '@/src/data/models/Budget';
import type BudgetScope from '@/src/data/models/BudgetScope';
import type Journal from '@/src/data/models/Journal';
import type {
  AccountId,
  BudgetId,
  JournalId,
  WorkplaceId,
} from '@/src/types/ids';

export type AccountSyncIntent =
  | {
      kind: 'account.upsert';
      workplaceId: WorkplaceId;
      accountId: AccountId;
      openingJournalId?: JournalId;
      openingBalancesAccountId?: AccountId;
    }
  | {
      kind: 'account.tree_update';
      workplaceId: WorkplaceId;
      accountIds: readonly AccountId[];
    }
  | {
      kind: 'account.delete';
      workplaceId: WorkplaceId;
      accountId: AccountId;
    }
  | {
      kind: 'account.recover';
      workplaceId: WorkplaceId;
      accountId: AccountId;
    }
  | {
      kind: 'account.merge';
      workplaceId: WorkplaceId;
      targetAccountId: AccountId;
      sourceAccountIds: readonly AccountId[];
    };

export interface AccountOutboxPreloadWorkplace {
  accountsById: Map<AccountId, Account>;
  metadataByAccountId: Map<AccountId, AccountMetadata>;
  journalsById: Map<JournalId, Journal>;
  budgetsById: Map<BudgetId, Budget>;
  budgetScopesByBudgetId: Map<BudgetId, BudgetScope[]>;
}
