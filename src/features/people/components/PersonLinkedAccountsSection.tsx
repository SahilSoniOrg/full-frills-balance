import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppText,
  Icon,
  IconButton,
  ListGroup,
  ListRow,
  PressScaleTouchable,
} from '@/src/components/core';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { useAfterDismiss } from '@/src/components/overlays/useAfterDismiss';
import { peopleStrings } from '@/src/constants/copy/domains/peopleStrings';
import { Size } from '@/src/constants/design-tokens';
import { Box, Inline, Stack } from '@/src/design-system';
import { getCurrencyPrecision } from '@/src/domain/money/currencyPrecision';
import { safeAdd } from '@/src/domain/money/money';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';
import { useState } from 'react';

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

type Props = {
  linkedAccounts: readonly LinkedAccount[];
  onLink: (type: AccountType) => void;
  onOpenAccount: (accountId: AccountId) => void;
  onUnlinkAccount?: (accountId: AccountId) => void;
  formatAmount: (amount: number, currencyCode: string) => string;
};

function getCategoryRows() {
  const accountCategories = peopleStrings.accountCategories;
  return [
    [
      { type: AccountType.ASSET, label: accountCategories.receivable, tone: 'income' },
      { type: AccountType.LIABILITY, label: accountCategories.payable, tone: 'expense' },
    ],
    [
      { type: AccountType.EXPENSE, label: accountCategories.expense, tone: 'expense' },
      { type: AccountType.INCOME, label: accountCategories.income, tone: 'income' },
    ],
  ] as const;
}

type Category = ReturnType<typeof getCategoryRows>[number][number];

function summarizeCategory(
  accounts: readonly LinkedAccount[],
  formatAmount: Props['formatAmount'],
) {
  const currency = accounts[0]?.account.currencyCode;
  if (!currency) return { text: peopleStrings.noLinkedAccounts, hasAmount: false };
  if (accounts.some(({ account }) => account.currencyCode !== currency)) {
    return { text: peopleStrings.accountCount(accounts.length), hasAmount: false };
  }

  const precision = getCurrencyPrecision(currency);
  const total = accounts.reduce(
    (sum, { unassignedState }) =>
      safeAdd(sum, unassignedState.ledgerBalanceInNormalDirection, precision),
    0,
  );
  return { text: formatAmount(total, currency), hasAmount: total !== 0 };
}

export function PersonLinkedAccountsSection({
  linkedAccounts,
  onLink,
  onOpenAccount,
  onUnlinkAccount,
  formatAmount,
}: Props) {
  useCopyTone();
  const categoryRows = getCategoryRows();
  const [sheet, setSheet] = useState<{ type: Category['type']; visible: boolean } | null>(null);
  const afterDismiss = useAfterDismiss();
  const selected = sheet
    ? categoryRows.flat().find(category => category.type === sheet.type)
    : undefined;

  const close = () => setSheet(current => current && { ...current, visible: false });
  const runAfterClose = (action: () => void) => {
    afterDismiss.run(action);
    close();
  };

  const selectedAccounts = selected
    ? linkedAccounts.filter(({ account }) => account.accountType === selected.type)
    : [];

  return (
    <Stack paddingHorizontal="xs" gap="xs" testID="person-linked-accounts-grid">
      {categoryRows.map(row => (
        <Inline key={row[0].type} gap="xs">
          {row.map(category => {
            const accounts = linkedAccounts.filter(
              ({ account }) => account.accountType === category.type,
            );
            const summary = summarizeCategory(accounts, formatAmount);
            return (
              <Box key={category.type} flex={1} minWidth={0}>
                <PressScaleTouchable
                  accessibilityRole="button"
                  accessibilityLabel={`${category.label}, ${summary.text}`}
                  onPress={() => setSheet({ type: category.type, visible: true })}
                  testID={`person-account-category-${category.type}`}
                >
                  <AppCard variant="outline" radius="lg" padding="sm">
                    <Inline alignItems="center" justifyContent="space-between" gap="xs">
                      <Box flex={1}>
                        <AppText variant="bodySmall" weight="semibold">
                          {category.label}
                        </AppText>
                      </Box>
                      <AppIcon name={Icon.ChevronRight} size={Size.iconXs} color="textSecondary" />
                    </Inline>
                    <AppText
                      variant="caption"
                      color={summary.hasAmount ? category.tone : 'secondary'}
                      tabular
                    >
                      {summary.text}
                    </AppText>
                  </AppCard>
                </PressScaleTouchable>
              </Box>
            );
          })}
        </Inline>
      ))}

      {sheet && selected ? (
        <ModalSurface
          visible={sheet.visible}
          title={peopleStrings.accountCategoryTitle(selected.label)}
          onClose={close}
          onDismiss={() => {
            setSheet(null);
            afterDismiss.onDismiss();
          }}
          position="bottomSheet"
          fixedHeight={false}
          contentTestID="person-account-category-sheet"
          footer={
            <AppButton
              accessibilityLabel={peopleStrings.linkAccountForCategory(selected.label)}
              onPress={() => runAfterClose(() => onLink(selected.type))}
            >
              {peopleStrings.linkAccount}
            </AppButton>
          }
        >
          {selectedAccounts.length === 0 ? (
            <AppText color="secondary">{peopleStrings.noLinkedAccounts}</AppText>
          ) : (
            <ListGroup variant="plain" dividerInset="none">
              {selectedAccounts.map(({ account, unassignedState }) => {
                const unlink = onUnlinkAccount
                  ? () => runAfterClose(() => onUnlinkAccount(account.id))
                  : undefined;

                return (
                  <Inline key={account.id} alignItems="center" gap="sm">
                    <Box flex={1} minWidth={0}>
                      <ListRow
                        leading={<AccountAvatar account={account} size={Size.sm} />}
                        title={account.name}
                        subtitle={`${account.currencyCode} · ${formatAmount(
                          unassignedState.ledgerBalanceInNormalDirection,
                          account.currencyCode,
                        )}`}
                        onPress={() => runAfterClose(() => onOpenAccount(account.id))}
                        onLongPress={unlink}
                        testID={`person-linked-account-${account.id}`}
                      />
                    </Box>
                    {unlink ? (
                      <IconButton
                        name={Icon.Close}
                        size={Size.iconSm}
                        variant="clear"
                        accessibilityLabel={`${peopleStrings.unlinkAccountConfirm} ${account.name}`}
                        onPress={unlink}
                      />
                    ) : null}
                  </Inline>
                );
              })}
            </ListGroup>
          )}
        </ModalSurface>
      ) : null}
    </Stack>
  );
}
