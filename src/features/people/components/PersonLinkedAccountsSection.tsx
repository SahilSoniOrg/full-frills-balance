import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { FilterChipButton, Icon } from '@/src/components/core';
import { Size } from '@/src/constants';
import { Box, Inline } from '@/src/design-system';
import type { ComponentVariant } from '@/src/design-system/variants';
import { personAccountRole } from '@/src/services/people/peopleLedgerReads';
import type { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';

type LinkedAccount = {
  account: {
    id: AccountId;
    name: string;
    accountType: AccountType;
    currencyCode: string;
    icon?: string | null;
    color?: string | null;
  };
  unassignedState: {
    ledgerBalanceInNormalDirection: number;
  };
};

type PersonBookRole = NonNullable<ReturnType<typeof personAccountRole>>;

type Props = {
  personName: string;
  linkedAccounts: readonly LinkedAccount[];
  onLink: () => void;
  onOpenAccount: (accountId: AccountId) => void;
  onUnlinkAccount?: (accountId: AccountId) => void;
  formatAmount: (amount: number, currencyCode: string) => string;
};

/** Short chip label + spoken meaning + money tint (person name already lives in the hero). */
function bookPresentation(role: PersonBookRole): {
  chipLabel: string;
  meaning: string;
  tone: ComponentVariant;
} {
  switch (role) {
    case 'receivable':
      return { chipLabel: 'Receivable', meaning: "Money you'll get back", tone: 'income' };
    case 'payable':
      return { chipLabel: 'Payable', meaning: 'Money you need to give', tone: 'expense' };
    case 'expense':
      return { chipLabel: 'Expense', meaning: "Money you won't get back", tone: 'expense' };
    case 'income':
      return {
        chipLabel: 'Income',
        meaning: "Money from them you don't return",
        tone: 'income',
      };
  }
}

export function PersonLinkedAccountsSection({
  personName,
  linkedAccounts,
  onLink,
  onOpenAccount,
  onUnlinkAccount,
  formatAmount,
}: Props) {
  if (linkedAccounts.length === 0) {
    return (
      <Box paddingHorizontal="xs" testID="person-linked-accounts-strip">
        <FilterChipButton
          icon={Icon.Plus}
          label="Link account"
          density="compact"
          accessibilityLabel="Link existing account"
          onPress={onLink}
          testID="person-hero-empty-linked-accounts"
        />
      </Box>
    );
  }

  return (
    <Box paddingHorizontal="xs" testID="person-linked-accounts-strip">
      <Inline gap="xs" flexWrap="wrap" alignItems="center">
        {linkedAccounts.map(linked => {
          const role = personAccountRole(linked.account.accountType);
          if (!role) return null;
          const { chipLabel, meaning, tone } = bookPresentation(role);
          const amount = formatAmount(
            linked.unassignedState.ledgerBalanceInNormalDirection,
            linked.account.currencyCode,
          );
          return (
            <FilterChipButton
              key={linked.account.id}
              leading={<AccountAvatar account={linked.account} size={Size.xxs} />}
              label={chipLabel}
              caption={amount}
              tone={tone}
              density="compact"
              accessibilityLabel={`${linked.account.name}. ${meaning}: ${amount}. Open account for ${personName}`}
              accessibilityHint={onUnlinkAccount ? 'Long press to unlink' : undefined}
              onPress={() => onOpenAccount(linked.account.id)}
              onLongPress={onUnlinkAccount ? () => onUnlinkAccount(linked.account.id) : undefined}
              testID={`person-linked-account-${linked.account.id}`}
            />
          );
        })}
        <FilterChipButton
          icon={Icon.Plus}
          label="Link"
          density="compact"
          accessibilityLabel="Link existing account"
          onPress={onLink}
          testID="person-hero-link-account-button"
        />
      </Inline>
    </Box>
  );
}
