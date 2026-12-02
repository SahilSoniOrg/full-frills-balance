import { AppText } from '@/src/components/core';
import { MetricHeroCard } from '@/src/components/shared/MetricHeroCard';
import { peopleStrings } from '@/src/constants/copy/domains/peopleStrings';
import { Spacing } from '@/src/constants/design-tokens';
import { useEffectivePrivacyMode } from '@/src/contexts/PrivacyScope';
import { Separator, Stack } from '@/src/design-system';
import { flowSignForAmount, signPrefix } from '@/src/domain/accounting/presentationPolicy';
import { useTheme } from '@/src/hooks/use-theme';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { ProportionalBar } from '@/src/components/shared/ProportionalBar';

type Props = {
  currencyCode: string;
  owedToYou: number;
  youOwe: number;
  children?: ReactNode;
};

export function PeopleBalanceOverview({ currencyCode, owedToYou, youOwe, children }: Props) {
  const { theme } = useTheme();
  const isPrivacyMode = useEffectivePrivacyMode();
  const net = owedToYou - youOwe;
  const total = owedToYou + youOwe;
  const showRatioBar = !isPrivacyMode && total > 0;
  const owedToYouShare = total > 0 ? Math.min(1, Math.max(0, owedToYou / total)) : 0;

  return (
    <MetricHeroCard
      title={peopleStrings.netBalance(currencyCode)}
      amount={Math.abs(net)}
      currencyCode={currencyCode}
      prefix={signPrefix(flowSignForAmount(net))}
      middle={
        showRatioBar ? (
          <ProportionalBar
            segments={[
              { key: 'owed-to-you', weight: owedToYouShare, color: theme.income },
              { key: 'you-owe', weight: 1 - owedToYouShare, color: theme.expense },
            ].filter(segment => segment.weight > 0)}
            layout="separated"
            style={styles.balanceBar}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        ) : null
      }
      left={{
        dotColor: theme.income,
        label: peopleStrings.owedToYou,
        amount: owedToYou,
        moneyColor: 'income',
      }}
      right={{
        dotColor: theme.expense,
        label: peopleStrings.youOwe,
        amount: youOwe,
        moneyColor: 'expense',
      }}
      footer={
        children ? (
          <Stack gap="sm" marginTop="sm">
            <Separator background="divider" />
            {children}
          </Stack>
        ) : null
      }
    />
  );
}

export function PeopleBalanceOverviewSecondary({ entries }: { entries: readonly string[] }) {
  if (entries.length === 0) return null;
  return (
    <Stack gap="xs">
      <AppText variant="overline" color="secondary">
        {peopleStrings.otherCurrencies}
      </AppText>
      {entries.map(entry => (
        <AppText key={entry} variant="bodySmall" color="secondary" tabular>
          {entry}
        </AppText>
      ))}
    </Stack>
  );
}

const styles = StyleSheet.create({ balanceBar: { marginTop: Spacing.sm } });
