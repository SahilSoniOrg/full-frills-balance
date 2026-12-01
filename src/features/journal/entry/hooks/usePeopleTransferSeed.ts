import { logger } from '@/src/services/observability/logger';
import { lineAccountPatch } from '@/src/services/journal/journalEditorHelpers';
import { peopleReadService } from '@/src/services/people';
import type { JournalEntryLine } from '@/src/types/domainJournal';
import { AccountType, TransactionType } from '@/src/types/enums';
import {
  EMPTY_ACCOUNT_ID,
  type OpenItemId,
  type PersonId,
  type WorkplaceId,
} from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';
import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react';

type PeopleTransferSeed = {
  workplaceId: WorkplaceId;
  workplaceCurrency: string;
  personId?: PersonId;
  openItemId?: OpenItemId;
  amount?: string;
  accounts: readonly Pick<AccountFields, 'id' | 'name' | 'accountType' | 'currencyCode'>[];
  setLines: Dispatch<SetStateAction<JournalEntryLine[]>>;
};

export function usePeopleTransferSeed({
  workplaceId,
  workplaceCurrency,
  personId,
  openItemId,
  amount,
  accounts,
  setLines,
}: PeopleTransferSeed) {
  const hasAccounts = accounts.length > 0;
  const latestAccounts = useRef(accounts);
  const settledRequest = useRef<string | null>(null);
  useLayoutEffect(() => {
    latestAccounts.current = accounts;
  }, [accounts]);

  useLayoutEffect(() => {
    if (!personId || !hasAccounts) return;
    const request = JSON.stringify([workplaceId, workplaceCurrency, personId, openItemId, amount]);
    if (settledRequest.current === request) return;

    let active = true;
    void peopleReadService
      .getPersonDetail(workplaceId, personId, workplaceCurrency)
      .then(detail => {
        if (!active || !detail) return;
        const linked = detail.linkedAccounts;
        const item = openItemId
          ? detail.openItems.find(row => row.item.id === openItemId)
          : undefined;
        const personAccount =
          (item && latestAccounts.current.find(account => account.id === item.item.accountId)) ||
          linked.find(
            entry =>
              (entry.account.accountType === AccountType.ASSET ||
                entry.account.accountType === AccountType.LIABILITY) &&
              entry.unassignedState.ledgerBalanceInNormalDirection > 0,
          )?.account ||
          linked.find(entry => entry.account.accountType === AccountType.ASSET)?.account ||
          linked.find(entry => entry.account.accountType === AccountType.LIABILITY)?.account;
        if (!personAccount) return;

        settledRequest.current = request;
        const direction =
          personAccount.accountType === AccountType.ASSET
            ? TransactionType.CREDIT
            : TransactionType.DEBIT;
        const patch = lineAccountPatch(personAccount.id, personAccount, personAccount.accountType);
        const openItemAmount =
          !amount && item && item.item.accountId === personAccount.id && item.remainder > 0
            ? String(item.remainder)
            : undefined;
        setLines(current => {
          const leg = current.find(line => line.transactionType === direction);
          // The account determines the amount's currency. Leave both alone once the draft has input.
          if (!leg || leg.accountId !== EMPTY_ACCOUNT_ID || leg.amount !== (amount ?? '')) {
            return current;
          }
          const sourceLeg = current.find(line => line.transactionType === TransactionType.CREDIT);
          const sourceAccount =
            sourceLeg && sourceLeg.accountId !== EMPTY_ACCOUNT_ID
              ? latestAccounts.current.find(account => account.id === sourceLeg.accountId)
              : undefined;
          const shouldSeedSourceLeg = Boolean(
            direction === TransactionType.DEBIT &&
            openItemAmount &&
            sourceLeg &&
            sourceLeg.amount === '' &&
            (!sourceAccount || sourceAccount.currencyCode === personAccount.currencyCode),
          );

          return current.map(line => {
            if (line === leg) return { ...line, ...patch, amount: openItemAmount ?? line.amount };
            if (shouldSeedSourceLeg && sourceLeg && openItemAmount && line === sourceLeg) {
              return { ...line, amount: openItemAmount };
            }
            return line;
          });
        });
      })
      .catch(error => {
        if (active) logger.warn('Could not load People transfer details', { error });
      });
    return () => {
      active = false;
    };
  }, [amount, hasAccounts, openItemId, personId, setLines, workplaceCurrency, workplaceId]);
}
