import { useStsMoneyFormat } from '@/src/components/shared/moneyFormat';
import { AppText, ColoredDot, PressScaleTouchable } from '@/src/components/core';
import { AppConfig, Size } from '@/src/constants';
import { Stack, Inline } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import type { ComponentVariant } from '@/src/design-system/variants';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

const METRIC_COLUMNS_MIN_WIDTH = 560;

type SafeToSpendMetricKey = 'committed' | 'debts';

interface SafeToSpendMetric {
  key: SafeToSpendMetricKey;
  label: string;
  value: string;
  dotColor: string;
  textColor: ComponentVariant;
}

interface SafeToSpendBreakdownMetricsProps {
  committedTotal: number;
  committedLiabilities: number;
  currencyCode: string;
  loading?: boolean;
  detailsReady: boolean;
  onPress: (item: SafeToSpendMetricKey) => void;
}

export function SafeToSpendBreakdownMetrics({
  committedTotal,
  committedLiabilities,
  currencyCode,
  loading = false,
  detailsReady,
  onPress,
}: SafeToSpendBreakdownMetricsProps) {
  const { theme } = useTheme();
  const labels = AppConfig.strings.dashboard.safeToSpendUi;
  const formatSts = useStsMoneyFormat(loading);
  const [contentWidth, setContentWidth] = useState(0);
  const useColumns = contentWidth >= METRIC_COLUMNS_MIN_WIDTH;
  const items: SafeToSpendMetric[] = [
    {
      key: 'committed',
      label: labels.committedPrefix,
      value: formatSts(committedTotal, currencyCode),
      dotColor: theme.warning,
      textColor: 'warning',
    },
    {
      key: 'debts',
      label: labels.debtsPrefix,
      value: formatSts(committedLiabilities, currencyCode),
      dotColor: theme.error,
      textColor: 'error',
    },
  ];

  return (
    <View
      testID="safe-to-spend-breakdown-metrics"
      style={styles.container}
      onLayout={event => {
        const width = event.nativeEvent.layout.width;
        setContentWidth(previousWidth => (previousWidth === width ? previousWidth : width));
      }}
    >
      <Inline gap={useColumns ? 'xl' : 'md'} wrap={useColumns ? undefined : 'wrap'}>
        {items.map(item => (
          <PressScaleTouchable
            key={item.key}
            onPress={() => onPress(item.key)}
            disabled={!detailsReady}
            style={useColumns ? styles.columnMetric : styles.compactMetric}
            accessibilityRole="button"
            accessibilityLabel={`${item.label} ${item.value}`}
          >
            {useColumns ? (
              <Stack gap="xs">
                <Inline align="center" gap="xs">
                  <ColoredDot color={item.dotColor} />
                  <AppText variant="caption" color="secondary" numberOfLines={1}>
                    {item.label}
                  </AppText>
                </Inline>
                <AppText
                  variant="subheading"
                  weight="semibold"
                  tabular
                  color={item.textColor}
                  numberOfLines={1}
                >
                  {item.value}
                </AppText>
              </Stack>
            ) : (
              <Inline align="center" gap="xs">
                <ColoredDot color={item.dotColor} />
                <AppText variant="caption" color="secondary" numberOfLines={1}>
                  {item.label}
                </AppText>
                <AppText
                  variant="caption"
                  weight="semibold"
                  tabular
                  color={item.textColor}
                  numberOfLines={1}
                >
                  {item.value}
                </AppText>
              </Inline>
            )}
          </PressScaleTouchable>
        ))}
      </Inline>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  columnMetric: {
    flex: 1,
    minWidth: 0,
    minHeight: Size.touchTarget,
    justifyContent: 'center',
  },
  compactMetric: {
    flexShrink: 1,
    minHeight: Size.touchTarget,
    justifyContent: 'center',
  },
});
