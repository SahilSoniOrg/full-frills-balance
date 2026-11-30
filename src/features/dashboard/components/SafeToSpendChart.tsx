import { LineChart } from '@/src/components/charts/LineChart';
import { buildLineChartAccessibilitySummary } from '@/src/components/charts/line/lineChartAccessibility';
import { useStsMoneyFormat } from '@/src/components/shared/moneyFormat';
import { Icon, AppIcon, AppText, type IconName } from '@/src/components/core';
import { AppConfig, Opacity, Spacing } from '@/src/constants';
import { withOpacity } from '@/src/design-system/colorMath';
import { Inline, Separator, Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useDashboardFeatureActions } from '@/src/features/dashboard/hooks/useDashboardFeatureActions';
import {
  SafeToSpendDataPoint,
  SafeToSpendProjection,
} from '@/src/services/simulation/safeToSpendDashboardProjection';
import dayjs from 'dayjs';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { signColorKey, signPrefix, statusTone } from '@/src/domain/accounting/presentationPolicy';

interface SafeToSpendChartProps {
  projection: SafeToSpendProjection;
  forecastDays: number;
  safeToSpend: number;
  isOverCommitted: boolean;
  currencyCode: string;
  isLoading?: boolean;
}

export const SafeToSpendChart = ({
  projection,
  forecastDays,
  safeToSpend,
  isOverCommitted,
  currencyCode,
  isLoading = false,
}: SafeToSpendChartProps) => {
  const { theme } = useTheme();
  const [chartWidth, setChartWidth] = React.useState(0);
  const labels = AppConfig.strings.dashboard.safeToSpendUi;
  const formatSts = useStsMoneyFormat(isLoading);
  const safeDaysLabel =
    isOverCommitted || projection.safeDaysCount === undefined
      ? undefined
      : projection.safeDaysCount === null
        ? labels.financiallySecure
        : `Safe for ${projection.safeDaysCount > AppConfig.defaults.safeToSpendDaysCap ? `${AppConfig.defaults.safeToSpendDaysCap}+` : projection.safeDaysCount} d`;

  const { trackChartPoint } = useDashboardFeatureActions();
  const analyticsTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (analyticsTimeoutRef.current) {
        clearTimeout(analyticsTimeoutRef.current);
      }
    };
  }, []);

  const historyPoints = projection?.history || [];
  const projectionPoints = projection?.projection || [];
  const safeToSpendCrossing = projectionPoints.slice(1).find((point, index) => {
    const previous = projectionPoints[index];
    return (previous.value - safeToSpend) * (point.value - safeToSpend) <= 0;
  });
  const safeToSpendCrossingDate = safeToSpendCrossing
    ? dayjs(safeToSpendCrossing.timestamp).format('MMM D')
    : 'Not reached';

  type SafeToSpendChartPoint = SafeToSpendDataPoint & { x: number; y: number; isHistory: boolean };
  const data: SafeToSpendChartPoint[] = [
    ...historyPoints.map(p => ({ ...p, x: p.timestamp, y: p.value, isHistory: true })),
    ...projectionPoints.map(p => ({ ...p, x: p.timestamp, y: p.value, isHistory: false })),
  ];
  const accessibilitySummary = buildLineChartAccessibilitySummary({
    chartName: `${labels.cashBalanceChart(forecastDays)}. ${labels.chartTimeline}`,
    data,
    formatValue: value => formatSts(value, currencyCode),
    formatDate: timestamp => dayjs(timestamp).format('MMM D'),
  });

  const minX =
    data.length > 0 ? Math.min(...data.map(d => d.x)) : dayjs().subtract(7, 'day').valueOf();
  const maxX =
    data.length > 0 ? Math.max(...data.map(d => d.x)) : dayjs().add(forecastDays, 'day').valueOf();

  const isCompactHeader = chartWidth > 0 && chartWidth < 360;
  const tickCount = AppConfig.defaults.chartTickCount;
  const xTicks = [];
  for (let i = 0; i < tickCount; i++) {
    xTicks.push(minX + ((maxX - minX) * i) / (tickCount - 1));
  }

  const zeroLine = { value: 0, label: '0', color: theme.error, strokeDasharray: '2,2' };
  // In the shortfall state Safe to Spend is ₹0, so a green line would contradict the headline.
  const extraHorizontalLines = isOverCommitted
    ? [zeroLine]
    : [
        zeroLine,
        {
          value: safeToSpend,
          label: `Safe to spend · ${safeToSpendCrossingDate}`,
          color: theme.primary,
          strokeDasharray: '4,4',
        },
      ];

  return (
    <View
      style={{ width: '100%', minWidth: 0, overflow: 'visible', zIndex: 1 }}
      onLayout={event => {
        const width = event.nativeEvent.layout.width;
        setChartWidth(previousWidth => (previousWidth === width ? previousWidth : width));
      }}
    >
      <View style={[styles.chartHeader, isCompactHeader ? styles.chartHeaderCompact : null]}>
        <AppText variant="body" weight="medium">
          {labels.cashBalanceChart(forecastDays)}
        </AppText>
        {!isOverCommitted &&
          projection?.safeDaysCount !== null &&
          projection?.safeDaysCount !== undefined && (
            <View
              style={[
                styles.safetyMetricContainer,
                {
                  marginTop: 0,
                  paddingVertical: 2,
                  paddingHorizontal: 6,
                  backgroundColor: withOpacity(theme.success, Opacity.hover),
                  borderColor: withOpacity(theme.success, Opacity.active),
                  borderWidth: 1,
                },
              ]}
            >
              <AppIcon
                name={Icon.CheckCircle}
                fallbackIcon={Icon.CheckCircle}
                size={12}
                color={theme.success}
              />
              <AppText variant="caption" weight="bold" color="success">
                {safeDaysLabel}
              </AppText>
            </View>
          )}
        {!isOverCommitted && projection?.safeDaysCount === null && (
          <View
            style={[
              styles.safetyMetricContainer,
              {
                marginTop: 0,
                paddingVertical: 2,
                paddingHorizontal: 6,
                backgroundColor: withOpacity(theme.success, Opacity.hover),
                borderColor: withOpacity(theme.success, Opacity.active),
                borderWidth: 1,
              },
            ]}
          >
            <AppIcon
              name={Icon.CheckCircle}
              fallbackIcon={Icon.CheckCircle}
              size={12}
              color={theme.success}
            />
            <AppText variant="caption" weight="bold" color="success">
              {labels.financiallySecure}
            </AppText>
          </View>
        )}
      </View>
      <View style={{ width: '100%', minWidth: 0, overflow: 'visible' }}>
        {chartWidth > 0 ? (
          <LineChart
            data={data}
            width={chartWidth}
            currencyCode={currencyCode}
            accessibilitySummary={accessibilitySummary}
            height={AppConfig.layout.safeToSpendChartHeight}
            color={isOverCommitted ? theme.error : theme.primary}
            xTicks={xTicks}
            formatXTick={x => dayjs(x).format('MMM D')}
            todayX={dayjs().endOf('day').valueOf()}
            extraHorizontalLines={extraHorizontalLines}
            avoidPointVertical={true}
            onPress={index => {
              if (index === -1) {
                if (analyticsTimeoutRef.current) {
                  clearTimeout(analyticsTimeoutRef.current);
                  analyticsTimeoutRef.current = null;
                }
                return;
              }
              const point = data[index];
              if (!point) return;

              if (analyticsTimeoutRef.current) {
                clearTimeout(analyticsTimeoutRef.current);
              }

              analyticsTimeoutRef.current = setTimeout(() => {
                trackChartPoint({
                  dayOffset: dayjs(point.x).diff(dayjs().startOf('day'), 'day'),
                  isHistory: point.isHistory,
                  hasDetails: (point.details?.length ?? 0) > 0,
                });
                analyticsTimeoutRef.current = null;
              }, 1000); // 1-second debounce to avoid tracking rapid scrubbing/swiping
            }}
            renderTooltipContent={index => {
              const point = data[index];
              if (!point) return null;

              const plannedDetails =
                point.details?.filter(
                  d =>
                    d.context === 'PLANNED' ||
                    d.context === 'PLANNED_PAYMENT' ||
                    d.context === 'PLANNED_JOURNAL' ||
                    d.context === 'RESOLVED' ||
                    d.context?.includes('PLANNED'),
                ) || [];

              const plannedInflowTotal = plannedDetails
                .filter(d => d.type === 'INFLOW')
                .reduce((sum, d) => sum + d.amount, 0);

              const toBeSpentDetails =
                point.details?.filter(d => d.type === 'OUTFLOW' && d.context !== 'BUDGET') || [];

              const toBeSpentTotal = toBeSpentDetails.reduce((sum, d) => sum + d.amount, 0);

              return (
                <Stack gap="xs">
                  <Inline justifyContent="space-between" alignItems="center">
                    <AppText variant="caption" color="secondary">
                      {dayjs(point.x).format('MMM D, YYYY')} ·{' '}
                      {point.isHistory ? labels.chartHistory : labels.chartForecast}
                    </AppText>
                    {!point.isHistory && (
                      <AppIcon
                        name={Icon.TrendingUpDown}
                        size={12}
                        color={theme.primary}
                        style={{ opacity: Opacity.strong }}
                      />
                    )}
                  </Inline>

                  <AppText
                    variant="body"
                    weight="bold"
                    color={point.y < 0 ? statusTone('overdrawn') : 'primary'}
                  >
                    {formatSts(point.y, currencyCode)}
                  </AppText>

                  {((point.dailyBurn ?? 0) > 0 || (point.details?.length ?? 0) > 0) && (
                    <>
                      <Separator opacity={Opacity.hover} marginVertical="xs" />

                      {(point.dailyBurn ?? 0) > 0 && (
                        <View
                          style={{
                            backgroundColor: withOpacity(theme.error, Opacity.shadow),
                            paddingHorizontal: 6,
                            paddingVertical: 4,
                            borderRadius: 4,
                            marginBottom: 2,
                          }}
                        >
                          <Inline gap="xs" alignItems="center">
                            <AppIcon name={Icon.Flame} size={12} color={theme.expense} />
                            <AppText variant="caption" weight="bold" color={signColorKey(-1)}>
                              Daily Burn: {formatSts(point.dailyBurn!, currencyCode)}
                            </AppText>
                          </Inline>
                        </View>
                      )}

                      {(plannedInflowTotal > 0 || toBeSpentTotal > 0) && (
                        <View
                          style={{
                            backgroundColor: withOpacity(theme.warning, Opacity.shadow),
                            paddingHorizontal: 6,
                            paddingVertical: 4,
                            borderRadius: 4,
                            marginBottom: 2,
                            gap: 2,
                          }}
                        >
                          {plannedInflowTotal > 0 && (
                            <Inline gap="xs" alignItems="center">
                              <AppIcon name={Icon.Calendar} size={12} color={theme.income} />
                              <AppText variant="caption" weight="bold" color="income">
                                Planned Inflow:{' '}
                                {formatSts(plannedInflowTotal, currencyCode, {
                                  prefix: signPrefix(1),
                                })}
                              </AppText>
                            </Inline>
                          )}
                          {toBeSpentTotal > 0 && (
                            <Inline gap="xs" alignItems="center">
                              <AppIcon name={Icon.CreditCard} size={12} color={theme.expense} />
                              <AppText variant="caption" weight="bold" color="expense">
                                To Be Spent:{' '}
                                {formatSts(toBeSpentTotal, currencyCode, {
                                  prefix: signPrefix(-1),
                                })}
                              </AppText>
                            </Inline>
                          )}
                        </View>
                      )}

                      {point.details
                        ?.slice(0, AppConfig.defaults.maxTooltipDetails)
                        .map((detail, idx) => {
                          const isInflow = detail.type === 'INFLOW';
                          const isCcDate = detail.type === 'CC_DATE';

                          // Map context/type to consistent icons
                          let iconName: IconName = Icon.Receipt;
                          if (detail.context === 'BUDGET') iconName = Icon.PieChart;
                          else if (
                            detail.context === 'PLANNED' ||
                            detail.context === 'PLANNED_PAYMENT' ||
                            detail.context === 'PLANNED_JOURNAL' ||
                            detail.context === 'RESOLVED'
                          )
                            iconName = Icon.Calendar;
                          else if (detail.context === 'LIABILITY') iconName = Icon.CreditCard;
                          else if (detail.context === 'TRANSFER') iconName = Icon.Refresh;
                          else if (isCcDate) iconName = Icon.Calendar;

                          const color = isInflow
                            ? theme.income
                            : detail.context === 'LIABILITY' ||
                                detail.context === 'BUDGET' ||
                                detail.context === 'RESOLVED' ||
                                detail.context === 'PLANNED' ||
                                detail.context === 'PLANNED_PAYMENT' ||
                                detail.context === 'PLANNED_JOURNAL'
                              ? theme.expense
                              : theme.textSecondary;

                          return (
                            <Inline
                              key={idx}
                              gap="md"
                              justifyContent="space-between"
                              alignItems="center"
                            >
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <AppIcon name={iconName} size={12} color={color} />
                                <AppText variant="caption" color="secondary" numberOfLines={1}>
                                  {detail.name}
                                </AppText>
                              </View>
                              {detail.amount !== 0 && (
                                <AppText
                                  variant="caption"
                                  weight="bold"
                                  color={signColorKey(isInflow ? 1 : -1)}
                                >
                                  {formatSts(Math.abs(detail.amount), currencyCode, {
                                    prefix: signPrefix(isInflow ? 1 : -1),
                                  })}
                                </AppText>
                              )}
                            </Inline>
                          );
                        })}
                      {(point.details?.length || 0) > AppConfig.defaults.maxTooltipDetails && (
                        <AppText variant="caption" color="secondary" style={{ marginLeft: 14 }}>
                          + {point.details!.length - AppConfig.defaults.maxTooltipDetails} more
                        </AppText>
                      )}
                    </>
                  )}
                </Stack>
              );
            }}
          />
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  chartHeaderCompact: {
    alignItems: 'flex-start',
    gap: Spacing.xs,
  },
  safetyMetricContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: 100,
  },
});
