import { accountQueries } from '@/src/services/accounts/accountQueries';
import {
  observeAccountBalance,
  observeDirectPostingCounts,
} from '@/src/services/accounts/accountDerivedReads';
import { useObservable } from '@/src/hooks/useObservable';
import { AccountBalance } from '@/src/types/domainReadModels';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { PlainAccount } from '@/src/types/plainDtos';
import { of } from 'rxjs';
/**
 * Hook to reactively get all accounts
 * @param loadData Optional flag to delay fetching (useful for performance optimization)
 */
export function useAccounts(workplaceId: WorkplaceId, loadData: boolean = true) {
  const {
    data: accounts,
    isLoading,
    version,
    error,
  } = useObservable(
    () => (loadData && workplaceId ? accountQueries.observeAll(workplaceId) : of([])),
    [loadData, workplaceId],
    [] as PlainAccount[],
  );
  return { accounts, isLoading, version, error };
}

/**
 * Hook to reactively get a single account by ID
 */
export function useAccount(accountId: AccountId | null, workplaceId: WorkplaceId) {
  const {
    data: account,
    isLoading,
    version,
    error,
  } = useObservable(
    () => (accountId ? accountQueries.observeById(workplaceId, accountId) : of(null)),
    [accountId, workplaceId],
    null as PlainAccount | null,
  );
  return { account, isLoading, version, error };
}

/**
 * Hook to reactively get account balance for a single account.
 * Uses targeted observeAccountBalance (not workplace-wide getAccountBalances).
 */
export function useAccountBalance(
  workplaceId: WorkplaceId,
  accountId: AccountId | null,
  _currencyCode: string,
) {
  const {
    data: balanceData,
    isLoading,
    version,
    error,
  } = useObservable(
    () => observeAccountBalance(workplaceId, accountId),
    [accountId, workplaceId],
    null as AccountBalance | null,
  );

  return { balanceData, isLoading, version, error };
}

export function useAccountPostingCounts(workplaceId: WorkplaceId, accounts: PlainAccount[]) {
  const { data: balancesByAccountId } = useObservable(
    () =>
      accounts.length && workplaceId
        ? observeDirectPostingCounts(
            workplaceId,
            accounts.map(account => account.id),
          )
        : of(new Map<AccountId, { directTransactionCount: number }>()),
    [accounts, workplaceId],
    new Map<AccountId, { directTransactionCount: number }>(),
    { resetKey: workplaceId, keepPreviousData: false },
  );
  return { balancesByAccountId };
}
