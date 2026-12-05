import { accountQueryRepository } from './AccountQueryRepository';
import { accountWriteRepository } from './AccountWriteRepository';
import type { AccountSyncIntent } from './accountOutbox';
import type Account from '@/src/data/models/Account';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

type AccountTreeTransactionPlan<T> = {
  prepareOps: () => readonly Model[];
  result: T;
  rebuildRequest?: { workplaceId: WorkplaceId; accountIds: readonly AccountId[]; fromDate: number };
  syncIntents?: readonly AccountSyncIntent[];
};

export class AccountTreeTransactionCoordinator {
  async run<T>(
    workplaceId: WorkplaceId,
    plan: (accounts: readonly Account[]) => Promise<AccountTreeTransactionPlan<T>>,
  ): Promise<T> {
    return accountWriteRepository.commitMutationPlan(async () => {
      const accounts = await accountQueryRepository.findAll(workplaceId);
      return plan(accounts);
    });
  }
}

export const accountTreeTransactionCoordinator = new AccountTreeTransactionCoordinator();
