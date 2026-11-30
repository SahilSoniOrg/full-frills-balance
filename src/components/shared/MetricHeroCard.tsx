import { MoneyText } from '@/src/components/shared/MoneyText';
import { AppText } from '@/src/components/core';
import { Spacing, Typography } from '@/src/constants';
import { Inline, Stack } from '@/src/design-system';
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
  /** Right of the title + amount (e.g. compact period control). */
  trailing?: ReactNode;
  /** Between the hero row and metric chips (e.g. people ratio bar). */
  middle?: ReactNode;
  left: MetricHeroBreakdown;
  right: MetricHeroBreakdown;
  footer?: ReactNode;
};

/** Dense strip summary for Accounts / Categories / People list headers. */
export function MetricHeroCard({
  title,
  amount,
  currencyCode,
  isLoading = false,
  amountColor,
  amountStyle,
  prefix,
  trailing,
  middle,
  left,
  right,
  footer,
}: MetricHeroCardProps) {
  return (
    <Stack gap="sm" style={styles.container}>
      <Inline align="center" gap="md" style={styles.heroRow}>
        <Stack gap="xs" style={styles.heroMain}>
          <AppText variant="caption" color="secondary" numberOfLines={1}>
            {title}
          </AppText>
          <MoneyText
            amount={amount}
            currencyCode={currencyCode}
            formatStyle="compact"
            prefix={prefix}
            loading={isLoading}
            variant="title"
            fit={{
              maxFontSize: Typography.roles.title.fontSize,
              minFontSize: Typography.sizes.xl,
              lineHeightRatio: Typography.roles.title.lineHeight / Typography.roles.title.fontSize,
            }}
            style={[amountStyle, amountColor ? { color: amountColor } : null]}
          />
        </Stack>
        {trailing ? <Stack style={styles.trailing}>{trailing}</Stack> : null}
      </Inline>

      {middle}

      <Inline gap="md" align="stretch" style={styles.chips}>
        <MetricBreakdownRow
          density="chip"
          dotColor={left.dotColor}
          label={left.label}
          amount={left.amount}
          currencyCode={currencyCode}
          isLoading={isLoading}
          moneyColor={left.moneyColor}
        />
        <MetricBreakdownRow
          density="chip"
          dotColor={right.dotColor}
          label={right.label}
          amount={right.amount}
          currencyCode={currencyCode}
          isLoading={isLoading}
          moneyColor={right.moneyColor}
        />
      </Inline>

      {footer}
    </Stack>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: Spacing.md,
    width: '100%',
  },
  heroRow: {
    width: '100%',
  },
  heroMain: {
    flex: 1,
    minWidth: 0,
  },
  trailing: {
    flexShrink: 0,
  },
  chips: {
    width: '100%',
  },
});
