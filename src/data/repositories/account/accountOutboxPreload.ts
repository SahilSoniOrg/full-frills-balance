import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AccountMetadata from '@/src/data/models/AccountMetadata';
import Budget from '@/src/data/models/Budget';
import BudgetScope from '@/src/data/models/BudgetScope';
import Journal from '@/src/data/models/Journal';
import { appendToMapArray } from '@/src/data/repositories/syncOutboxBatch';
import type { AccountId, BudgetId, JournalId, WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';
import type {
  AccountOutboxPreloadWorkplace,
  AccountSyncIntent,
} from './accountOutboxTypes';

export async function preloadAccountOutboxData(params: {
  intents: readonly AccountSyncIntent[];
  eagerOperations?: readonly Model[];
}): Promise<Map<WorkplaceId, AccountOutboxPreloadWorkplace>> {
  const { intents, eagerOperations = [] } = params;
  const accountIdsByWorkplace = new Map<WorkplaceId, Set<AccountId>>();
  const metadataAccountIdsByWorkplace = new Map<WorkplaceId, Set<AccountId>>();
  const journalIdsByWorkplace = new Map<WorkplaceId, Set<JournalId>>();
  const mergeWorkplaces = new Set<WorkplaceId>();

  const addId = <K, V>(map: Map<K, Set<V>>, key: K, value: V) => {
    let set = map.get(key);
    if (!set) {
      set = new Set();
      map.set(key, set);
    }
    set.add(value);
  };

  for (const intent of intents) {
    switch (intent.kind) {
      case 'account.upsert':
        addId(accountIdsByWorkplace, intent.workplaceId, intent.accountId);
        addId(metadataAccountIdsByWorkplace, intent.workplaceId, intent.accountId);
        if (intent.openingBalancesAccountId) {
          addId(accountIdsByWorkplace, intent.workplaceId, intent.openingBalancesAccountId);
        }
        if (intent.openingJournalId) {
          addId(journalIdsByWorkplace, intent.workplaceId, intent.openingJournalId);
        }
        break;
      case 'account.tree_update':
        for (const id of intent.accountIds) addId(accountIdsByWorkplace, intent.workplaceId, id);
        break;
      case 'account.delete':
        addId(accountIdsByWorkplace, intent.workplaceId, intent.accountId);
        break;
      case 'account.recover':
        addId(accountIdsByWorkplace, intent.workplaceId, intent.accountId);
        addId(metadataAccountIdsByWorkplace, intent.workplaceId, intent.accountId);
        break;
      case 'account.merge':
        mergeWorkplaces.add(intent.workplaceId);
        addId(accountIdsByWorkplace, intent.workplaceId, intent.targetAccountId);
        addId(metadataAccountIdsByWorkplace, intent.workplaceId, intent.targetAccountId);
        for (const id of intent.sourceAccountIds) {
          addId(accountIdsByWorkplace, intent.workplaceId, id);
        }
        break;
    }
  }

  for (const model of eagerOperations) {
    if (model instanceof Account) {
      addId(accountIdsByWorkplace, model.workplaceId, model.id);
    } else if (model instanceof AccountMetadata) {
      addId(accountIdsByWorkplace, model.workplaceId, model.accountId);
      addId(metadataAccountIdsByWorkplace, model.workplaceId, model.accountId);
    }
  }

  const allWorkplaces = new Set<WorkplaceId>([
    ...accountIdsByWorkplace.keys(),
    ...metadataAccountIdsByWorkplace.keys(),
    ...journalIdsByWorkplace.keys(),
    ...mergeWorkplaces,
  ]);
  const result = new Map<WorkplaceId, AccountOutboxPreloadWorkplace>();

  await Promise.all(
    [...allWorkplaces].map(async workplaceId => {
      if (mergeWorkplaces.has(workplaceId)) {
        const [accounts, metadata, journals, budgets, scopes] = await Promise.all([
          database.collections
            .get<Account>('accounts')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<AccountMetadata>('account_metadata')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<Journal>('journals')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<Budget>('budgets')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
          database.collections
            .get<BudgetScope>('budget_scopes')
            .query(Q.where('workplace_id', workplaceId))
            .fetch(),
        ]);
        const budgetScopesByBudgetId = new Map<BudgetId, BudgetScope[]>();
        for (const scope of scopes) {
          appendToMapArray(budgetScopesByBudgetId, scope.budgetId, scope);
        }
        result.set(workplaceId, {
          accountsById: new Map(accounts.map(account => [account.id, account])),
          metadataByAccountId: new Map(metadata.map(row => [row.accountId, row])),
          journalsById: new Map(journals.map(journal => [journal.id, journal])),
          budgetsById: new Map(budgets.map(budget => [budget.id, budget])),
          budgetScopesByBudgetId,
        });
        return;
      }

      const accountIds = [...(accountIdsByWorkplace.get(workplaceId) ?? [])];
      const metadataAccountIds = [...(metadataAccountIdsByWorkplace.get(workplaceId) ?? [])];
      const journalIds = [...(journalIdsByWorkplace.get(workplaceId) ?? [])];
      const [accounts, metadata, journals] = await Promise.all([
        accountIds.length > 0
          ? database.collections
              .get<Account>('accounts')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(accountIds)))
              .fetch()
          : Promise.resolve([] as Account[]),
        metadataAccountIds.length > 0
          ? database.collections
              .get<AccountMetadata>('account_metadata')
              .query(
                Q.where('workplace_id', workplaceId),
                Q.where('account_id', Q.oneOf(metadataAccountIds)),
              )
              .fetch()
          : Promise.resolve([] as AccountMetadata[]),
        journalIds.length > 0
          ? database.collections
              .get<Journal>('journals')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', Q.oneOf(journalIds)))
              .fetch()
          : Promise.resolve([] as Journal[]),
      ]);
      result.set(workplaceId, {
        accountsById: new Map(accounts.map(account => [account.id, account])),
        metadataByAccountId: new Map(metadata.map(row => [row.accountId, row])),
        journalsById: new Map(journals.map(journal => [journal.id, journal])),
        budgetsById: new Map(),
        budgetScopesByBudgetId: new Map(),
      });
    }),
  );

  return result;
}
