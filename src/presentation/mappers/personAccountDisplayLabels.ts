import { toAccountType } from '@/src/domain/accounts/accountClassification';
import { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';
import type { AccountFields } from '@/src/types/plainDtos';

type LinkedPerson = {
  personName: string;
  accountIds: readonly AccountId[];
};

export type PersonAccountDisplayLabels = {
  account: string;
  journal: string;
};

type Account = Pick<AccountFields, 'id' | 'name' | 'accountType' | 'currencyCode'>;

/** Presentation only: ledger account names and links remain unchanged. */
export function buildPersonAccountDisplayLabels(
  accounts: readonly Account[],
  people: readonly LinkedPerson[],
  defaultCurrency: string,
): Map<AccountId, PersonAccountDisplayLabels> {
  const accountsById = new Map(accounts.map(account => [account.id, account]));
  const candidates = people.flatMap(person =>
    person.accountIds.flatMap(id => {
      const account = accountsById.get(id);
      if (!account) return [];
      const type = toAccountType(account.accountType);
      const role =
        type === AccountType.ASSET
          ? 'Owes you'
          : type === AccountType.LIABILITY
            ? 'You owe'
            : type === AccountType.EXPENSE
              ? 'Shared cost'
              : type === AccountType.INCOME
                ? 'Shared income'
                : type === AccountType.EQUITY
                  ? 'Settled balance'
                  : undefined;
      if (!role) return [];
      const personName = person.personName;
      const currency = account.currencyCode.trim().toUpperCase();
      const accountLabel = `${personName} · ${role}`;
      const journalLabel =
        type === AccountType.ASSET
          ? `${personName} owes you`
          : type === AccountType.LIABILITY
            ? `You owe ${personName}`
            : `${role} · ${personName}`;
      return [{ account, currency, accountLabel, journalLabel }];
    }),
  );

  const currenciesByLabel = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const key = candidate.accountLabel.toLocaleLowerCase();
    const currencies = currenciesByLabel.get(key) ?? new Set<string>();
    currencies.add(candidate.currency);
    currenciesByLabel.set(key, currencies);
  }

  const withCurrency = candidates.map(candidate => {
    const showCurrency =
      !!candidate.currency &&
      (candidate.currency !== defaultCurrency.trim().toUpperCase() ||
        (currenciesByLabel.get(candidate.accountLabel.toLocaleLowerCase())?.size ?? 0) > 1);
    const suffix = showCurrency ? ` · ${candidate.currency}` : '';
    return {
      ...candidate,
      accountLabel: `${candidate.accountLabel}${suffix}`,
      journalLabel: `${candidate.journalLabel}${suffix}`,
    };
  });

  const labelCounts = new Map<string, number>();
  for (const candidate of withCurrency) {
    const key = candidate.accountLabel.toLocaleLowerCase();
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }

  return new Map(
    withCurrency.map(candidate => {
      const duplicate = (labelCounts.get(candidate.accountLabel.toLocaleLowerCase()) ?? 0) > 1;
      const suffix = duplicate ? ` · ${candidate.account.name}` : '';
      return [
        candidate.account.id,
        {
          account: `${candidate.accountLabel}${suffix}`,
          journal: `${candidate.journalLabel}${suffix}`,
        },
      ];
    }),
  );
}
