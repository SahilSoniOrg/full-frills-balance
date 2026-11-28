import { MoneyText } from '@/src/components/shared/MoneyText';
import { AppText } from '@/src/components/core';
import { Shape, Spacing } from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';
import type { ComponentVariant } from '@/src/design-system/variants';
import { StyleSheet, View } from 'react-native';

type MetricBreakdownRowProps = {
  dotColor: string;
  label: string;
  amount: number;
  currencyCode: string;
  isLoading?: boolean;
  moneyColor: ComponentVariant;
  /** Compact chip used by the dense strip hero. */
  density?: 'row' | 'chip';
};

export function MetricBreakdownRow({
  dotColor,
  label,
  amount,
  currencyCode,
  isLoading,
  moneyColor,
  density = 'row',
}: MetricBreakdownRowProps) {
  if (density === 'chip') {
    return (
      <Box
        flex={1}
        unsafe_backgroundRaw={dotColor}
        backgroundOpacity="hover"
        borderRadius="lg"
        paddingHorizontal="md"
        paddingVertical="md"
        style={styles.chip}
      >
        <Inline gap="sm" align="center" style={styles.chipInner}>
          <View style={[styles.chipDot, { backgroundColor: dotColor }]} />
          <Stack gap="none" style={styles.chipCopy}>
            <AppText variant="caption" color="secondary" numberOfLines={1}>
              {label}
            </AppText>
            <MoneyText
              amount={amount}
              currencyCode={currencyCode}
              formatStyle="compact"
              loading={isLoading}
              variant="bodySmall"
              weight="semibold"
              color={moneyColor}
            />
          </Stack>
        </Inline>
      </Box>
    );
  }

  return (
    <View style={styles.breakdownItem}>
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <View>
        <AppText variant="caption" color="secondary">
          {label}
        </AppText>
        <MoneyText
          amount={amount}
          currencyCode={currencyCode}
          formatStyle="compact"
          loading={isLoading}
          variant="heading"
          color={moneyColor}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  breakdownItem: {
    flex: 1,
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  dot: {
    width: Spacing.sm,
    height: Spacing.sm,
    borderRadius: Shape.radius.full,
    marginTop: Spacing.xs + 2,
  },
  chip: {
    minWidth: 0,
  },
  chipInner: {
    minWidth: 0,
  },
  chipCopy: {
    flex: 1,
    minWidth: 0,
  },
  chipDot: {
    width: Spacing.sm,
    height: Spacing.sm,
    borderRadius: Shape.radius.full,
    flexShrink: 0,
  },
});
