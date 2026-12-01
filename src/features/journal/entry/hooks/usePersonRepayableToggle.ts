import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';
import { expectedPersonAccount, type MoneyFlow } from '@/src/domain/people';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { ensurePersonAccount } from '@/src/services/people';
import { AccountType } from '@/src/types/enums';
import { asPersonId, EMPTY_ACCOUNT_ID, type AccountId, type WorkplaceId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import { useCallback, useEffect, useRef, useState } from 'react';

type PersonRepayableAccount = Pick<AccountFields, 'id' | 'name' | 'accountType' | 'currencyCode'>;

function resolveFlowRepayableState(accountType: AccountType | undefined, flow: MoneyFlow) {
  if (flow === 'outflow') {
    return {
      eligible: accountType === AccountType.ASSET || accountType === AccountType.EXPENSE,
      repayable: accountType === AccountType.ASSET,
    };
  }
  return {
    eligible: accountType === AccountType.LIABILITY || accountType === AccountType.INCOME,
    repayable: accountType === AccountType.LIABILITY,
  };
}

/** Manages "pay back / paid back" toggle state and account resolution for one journal leg. */
export function usePersonRepayableToggle({
  flow,
  enabled,
  accountId,
  account,
  peopleGroups,
  workplaceId,
  fallbackCurrency,
  onResolvedAccount,
}: {
  flow: MoneyFlow;
  enabled: boolean;
  accountId?: AccountId;
  account?: PersonRepayableAccount;
  peopleGroups?: readonly PersonPickerGroup[];
  workplaceId?: WorkplaceId;
  fallbackCurrency?: string;
  onResolvedAccount: (account: AccountFields) => void;
}) {
  const [optimistic, setOptimistic] = useState<{
    account: PersonRepayableAccount;
    personGroup: PersonPickerGroup;
  } | null>(null);
  const isResolvingRef = useRef(false);
  const latestAccountIdRef = useRef(accountId);
  useEffect(() => {
    latestAccountIdRef.current = accountId;
  }, [accountId]);

  const liveGroup =
    enabled && accountId && accountId !== EMPTY_ACCOUNT_ID
      ? peopleGroups?.find(group => group.accountIds.includes(accountId))
      : undefined;
  const optimisticMatch =
    enabled && accountId && optimistic?.account.id === accountId ? optimistic : null;

  const activeGroup = liveGroup ?? optimisticMatch?.personGroup;
  const activeAccount = account ?? optimisticMatch?.account;
  const { eligible, repayable } = resolveFlowRepayableState(activeAccount?.accountType, flow);
  const visible = Boolean(enabled && activeGroup && activeAccount && eligible);

  const onChange = useCallback(
    async (nextRepayable: boolean) => {
      if (!activeGroup || !workplaceId || isResolvingRef.current) return;
      const currency = activeAccount?.currencyCode ?? fallbackCurrency;
      if (!currency) return;

      const startAccountId = latestAccountIdRef.current;
      isResolvingRef.current = true;
      try {
        const role = expectedPersonAccount(flow, nextRepayable).role;
        const resolved = await ensurePersonAccount(
          workplaceId,
          asPersonId(activeGroup.personId),
          role,
          currency,
        );
        if (latestAccountIdRef.current !== startAccountId) return;
        setOptimistic({ account: resolved, personGroup: activeGroup });
        onResolvedAccount(resolved);
      } catch (error) {
        showErrorAlert(
          error instanceof Error ? error.message : 'Could not select a person account',
        );
      } finally {
        isResolvingRef.current = false;
      }
    },
    [
      activeAccount?.currencyCode,
      activeGroup,
      fallbackCurrency,
      flow,
      onResolvedAccount,
      workplaceId,
    ],
  );

  return {
    visible,
    personName: activeGroup?.personName ?? '',
    repayable,
    onChange,
  };
}
