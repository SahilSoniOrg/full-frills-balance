import { MoneyText } from '@/src/components/shared/MoneyText';
import { AppCard, AppText } from '@/src/components/core';
import { Spacing } from '@/src/constants';
import { Inline, Separator, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import type { ComponentVariant } from '@/src/design-system/variants';
import { type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import { MetricBreakdownRow } from './MetricBreakdownRow';

export type MetricHeroBreakdown = {
  dotColor: string;
  label: string;
  amount: number;
  moneyColor: ComponentVariant;
};

type MetricHeroCardProps = {
  title: string;
  amount: number;
  currencyCode: string;
  isLoading?: boolean;
  amountColor?: string;
  amountStyle?: StyleProp<TextStyle>;
  prefix?: string;
  /** Content between the hero amount and the breakdown (e.g. period control). */
  middle?: ReactNode;
  left: MetricHeroBreakdown;
  right: MetricHeroBreakdown;
  footer?: ReactNode;
};

/** Shared shell for dashboard metric summaries (net worth, cash flow). */
export function MetricHeroCard({
  title,
  amount,
  currencyCode,
  isLoading = false,
  amountColor,
  amountStyle,
  prefix,
  middle,
  left,
  right,
  footer,
}: MetricHeroCardProps) {
  const { theme } = useTheme();

  return (
    <AppCard
      elevation="md"
      padding="lg"
      radius="xxxl"
      style={[styles.container, { backgroundColor: theme.surface }]}
    >
      <Stack gap="xs" style={styles.heroMain}>
        <AppText variant="subheading" color="secondary">
          {title}
        </AppText>
        <MoneyText
          amount={amount}
          currencyCode={currencyCode}
          formatStyle="compact"
          prefix={prefix}
          loading={isLoading}
          variant="title"
          style={[styles.amount, amountStyle, amountColor ? { color: amountColor } : null]}
        />
      </Stack>

      {middle}

      <Inline align="flex-start" justifyContent="space-between" style={styles.breakdownContainer}>
        <MetricBreakdownRow
          dotColor={left.dotColor}
          label={left.label}
          amount={left.amount}
          currencyCode={currencyCode}
          isLoading={isLoading}
          moneyColor={left.moneyColor}
        />

        <Separator vertical background="divider" style={styles.divider} />

        <MetricBreakdownRow
          dotColor={right.dotColor}
          label={right.label}
          amount={right.amount}
          currencyCode={currencyCode}
          isLoading={isLoading}
          moneyColor={right.moneyColor}
        />
      </Inline>

      {footer}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: Spacing.md,
  },
  heroMain: {
    width: '100%',
  },
  amount: {
    marginBottom: Spacing.md,
  },
  breakdownContainer: {
    width: '100%',
  },
  divider: {
    marginHorizontal: Spacing.md,
  },
});
