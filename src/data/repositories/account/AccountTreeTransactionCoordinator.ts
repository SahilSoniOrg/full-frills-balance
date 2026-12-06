import { accountQueryRepository } from './AccountQueryRepository';
import { accountWriteRepository } from './AccountWriteRepository';
import type Account from '@/src/data/models/Account';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

type AccountTreeTransactionPlan<T> = {
  prepareOps: () => readonly Model[];
  result: T;
  rebuildRequest?: { workplaceId: WorkplaceId; accountIds: readonly AccountId[]; fromDate: number };
};

export class AccountTreeTransactionCoordinator {
  async run<T>(
    workplaceId: WorkplaceId,
    plan: (accounts: readonly Account[]) => Promise<AccountTreeTransactionPlan<T>>,
  ): Promise<T> {
    return accountWriteRepository.commitMutationPlan(async () => {
      const accounts = await accountQueryRepository.findAll(workplaceId);
      const planned = await plan(accounts);
      return { ...planned, workplaceId };
    });
  }
}

export const accountTreeTransactionCoordinator = new AccountTreeTransactionCoordinator();
