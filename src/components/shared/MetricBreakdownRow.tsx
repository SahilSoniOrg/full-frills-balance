import { MoneyText } from '@/src/components/shared/MoneyText';
import { AppText, PressScaleTouchable } from '@/src/components/core';
import { Shape, Spacing, Typography } from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';
import type { ComponentVariant } from '@/src/design-system/variants';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

const LEGEND_AMOUNT_FONT_SIZE = Typography.sizes.xs;
const LEGEND_ACTIVE_OPACITY = 0.7;

type MetricBreakdownRowProps = {
  dotColor: string;
  label: string;
  amount: number;
  currencyCode: string;
  isLoading?: boolean;
  moneyColor: ComponentVariant;
  /** Compact chip used by the dense strip hero. */
  density?: 'row' | 'chip' | 'legend';
  onPress?: () => void;
  percentage?: number;
};

export function MetricBreakdownRow({
  dotColor,
  label,
  amount,
  currencyCode,
  isLoading,
  moneyColor,
  density = 'row',
  onPress,
  percentage,
}: MetricBreakdownRowProps) {
  if (density === 'chip') {
    return (
      <MetricPressable onPress={onPress} style={styles.chipPress}>
        <Box
          flex={1}
          unsafe_backgroundRaw={dotColor}
          backgroundOpacity="hover"
          borderRadius="lg"
          paddingHorizontal="md"
          paddingVertical="md"
          style={styles.chip}
        >
          <Inline gap="sm" align="flex-start" style={styles.chipInner}>
            <View style={[styles.chipDot, { backgroundColor: dotColor }]} />
            <Stack gap="xs" style={styles.chipCopy}>
              <AppText variant="caption" color="secondary" numberOfLines={1}>
                {label}
              </AppText>
              <MoneyText
                amount={amount}
                currencyCode={currencyCode}
                formatStyle="compact"
                loading={isLoading}
                variant="heading"
                weight="semibold"
                color={moneyColor}
                fit={{
                  maxFontSize: Typography.roles.heading.fontSize,
                  minFontSize: Typography.sizes.sm,
                  lineHeightRatio:
                    Typography.roles.heading.lineHeight / Typography.roles.heading.fontSize,
                }}
              />
            </Stack>
          </Inline>
        </Box>
      </MetricPressable>
    );
  }

  if (density === 'legend') {
    return (
      <MetricPressable onPress={onPress} style={styles.legendItem}>
        <View style={[styles.dot, styles.legendDot, { backgroundColor: dotColor }]} />
        <View style={styles.legendNameWrap}>
          <AppText variant="caption" numberOfLines={1}>
            {label}
          </AppText>
        </View>
        <View style={styles.legendValueWrap}>
          {percentage !== undefined ? (
            <AppText variant="body" weight="bold">
              {percentage}%
            </AppText>
          ) : null}
          <MoneyText
            amount={amount}
            currencyCode={currencyCode}
            variant="caption"
            color="secondary"
            loading={isLoading}
            style={styles.legendAmount}
          />
        </View>
      </MetricPressable>
    );
  }

  return (
    <MetricPressable onPress={onPress} style={styles.breakdownItem}>
      <View style={[styles.dot, { backgroundColor: dotColor }]} />
      <View>
        <AppText variant="caption" color="secondary">
          {label}
        </AppText>
        {percentage !== undefined ? (
          <AppText variant="caption" weight="semibold">
            {percentage}%
          </AppText>
        ) : null}
        <MoneyText
          amount={amount}
          currencyCode={currencyCode}
          formatStyle="compact"
          loading={isLoading}
          variant="heading"
          color={moneyColor}
        />
      </View>
    </MetricPressable>
  );
}

function MetricPressable({
  onPress,
  style,
  children,
}: {
  onPress?: () => void;
  style?: object;
  children: ReactNode;
}) {
  if (!onPress) return <View style={style}>{children}</View>;
  return (
    <PressScaleTouchable onPress={onPress} style={style} activeOpacity={LEGEND_ACTIVE_OPACITY}>
      {children}
    </PressScaleTouchable>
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
  legendDot: {
    marginTop: 0,
  },
  chip: {
    minWidth: 0,
  },
  chipPress: {
    flex: 1,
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
    marginTop: Spacing.xs,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Spacing.xs,
  },
  legendNameWrap: {
    flex: 1,
    marginRight: Spacing.sm,
  },
  legendValueWrap: {
    alignItems: 'flex-end',
  },
  legendAmount: {
    fontSize: LEGEND_AMOUNT_FONT_SIZE,
  },
});
