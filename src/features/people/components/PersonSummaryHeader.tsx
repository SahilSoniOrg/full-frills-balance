import {
  AppButton,
  AppText,
  Icon,
  IconButton,
  PersonAvatar,
  type IconName,
} from '@/src/components/core';
import { titleAmountFitHug } from '@/src/components/shared/FitText';
import { MoneyText } from '@/src/components/shared/MoneyText';
import { peopleStrings } from '@/src/constants/copy/domains/peopleStrings';
import { Size } from '@/src/constants/design-tokens';
import { Box, Inline, Stack } from '@/src/design-system';
import type { PersonBalanceSummary } from '@/src/domain/people/personTypes';
import { useTheme } from '@/src/hooks/use-theme';
import type { PersonHeroBalance } from '../helpers/derivePersonHeroBalance';
import { PersonBalanceBadge } from './PersonBalanceBadge';
import { PersonBalanceInline } from './PersonBalanceInline';
import { PersonMetaBadges } from './PersonMetaBadges';

type PersonLike = {
  name: string;
  icon?: IconName | null;
  color?: string | null;
  isPinned?: boolean;
  archivedAt?: Date | string | null;
  defaultCurrencyCode?: string | null;
};

type Props = {
  person: PersonLike;
  summary: PersonBalanceSummary;
  balance: PersonHeroBalance;
  formatAmount: (amount: number, currencyCode: string) => string;
  hasBalanceWarning: boolean;
  onSettle: () => void;
};

export function PersonSummaryHeader({
  person,
  summary,
  balance,
  formatAmount,
  hasBalanceWarning,
  onSettle,
}: Props) {
  const { theme } = useTheme();
  const { settled, oneSided, multiCurrency, balanceLabel, heroAmount, heroCurrency, heroColor } =
    balance;

  return (
    <Box paddingHorizontal="xs" testID="person-summary-header">
      <Inline gap="md" alignItems="center">
        <PersonAvatar
          name={person.name}
          icon={person.icon ?? undefined}
          color={person.color ?? undefined}
          size={Size.buttonLg}
        />
        <Stack gap="xs" flex={1} minWidth={0}>
          <AppText variant="title" fontRole="display" numberOfLines={2}>
            {person.name}
          </AppText>
          <PersonMetaBadges
            isPinned={person.isPinned}
            currency={person.defaultCurrencyCode}
            archived={Boolean(person.archivedAt)}
          />
        </Stack>
        {settled ? (
          !hasBalanceWarning && (
            <IconButton
              name={Icon.CheckCircle}
              variant="clear"
              iconColor={theme.income}
              onPress={onSettle}
              accessibilityLabel={peopleStrings.allSettled}
              accessibilityHint={peopleStrings.allSettledMessage}
              testID="person-settled-status-button"
            />
          )
        ) : (
          <AppButton
            size="sm"
            variant="outline"
            onPress={onSettle}
            accessibilityLabel={peopleStrings.settleWith(person.name)}
            testID="person-settle-up-button"
          >
            {peopleStrings.settleUp}
          </AppButton>
        )}
      </Inline>

      {!settled ? (
        <Stack gap="xs" marginTop="md">
          <AppText variant="caption" color="secondary">
            {balanceLabel}
          </AppText>
          {multiCurrency ? (
            <PersonBalanceBadge
              summary={summary}
              personName={person.name}
              formatAmount={formatAmount}
            />
          ) : (
            <Inline gap="sm" alignItems="baseline" flexWrap="wrap">
              <MoneyText
                amount={Math.abs(heroAmount)}
                currencyCode={heroCurrency}
                variant="title"
                weight="semibold"
                color={heroColor}
                fit={titleAmountFitHug}
                testID="person-balance-amount"
              />
            </Inline>
          )}
          {!multiCurrency && !oneSided ? (
            <PersonBalanceInline
              summary={summary}
              personName={person.name}
              formatAmount={formatAmount}
            />
          ) : null}
        </Stack>
      ) : null}
    </Box>
  );
}
