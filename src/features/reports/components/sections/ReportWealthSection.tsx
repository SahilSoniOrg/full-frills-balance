import { AreaChart } from '@/src/components/charts/AreaChart';
import { BarChart } from '@/src/components/charts/BarChart';
import { ChartLegendItem } from '@/src/components/charts/ChartLegendItem';
import { ContextualExplanation } from '@/src/components/shared/ContextualExplanation';
import { AppConfig, REPORT_CHART_LAYOUT, Spacing } from '@/src/constants';
import { ReportChartCard } from '@/src/components/charts/ReportChartCard';
import { IncomeExpenseTooltipContent } from '@/src/features/reports/components/ReportTooltip';
import { ReportChartEmptyState } from '@/src/components/reports/ReportChartEmptyState';
import { ReportWealthTabVm } from '@/src/features/reports/hooks/reportTabTypes';
import { useTheme } from '@/src/hooks/use-theme';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

const WEALTH_CHART_HEIGHT = REPORT_CHART_LAYOUT.netWorthChartHeight;

interface ReportWealthSectionProps {
  vm: ReportWealthTabVm;
  chartWidth: number;
  explanationScope: {
    periodLabel: string;
    accountScopeLabel: string;
  };
}

export function ReportWealthSection({
  vm,
  chartWidth,
  explanationScope,
}: ReportWealthSectionProps) {
  const { theme } = useTheme();
  const { wealthAreaSeries, barChartData, dailyData, targetCurrency, onViewTransactions } = vm;
  const explanationContext = [
    { label: 'Period', value: explanationScope.periodLabel },
    { label: 'Accounts', value: explanationScope.accountScopeLabel },
  ];

  const [selectedAreaIndex, setSelectedAreaIndex] = useState<number | undefined>(undefined);
  const [selectedBarIndex, setSelectedBarIndex] = useState<number | undefined>(undefined);

  const renderAreaTooltip = useCallback(
    (index: number) => {
      const data = dailyData[index];
      if (!data) return null;

      return (
        <IncomeExpenseTooltipContent
          label={new Date(data.date).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}
          income={data.assets}
          expense={data.liabilities}
          currencyCode={targetCurrency}
          successColor={theme.success}
          errorColor={theme.error}
          onViewTransactions={() => onViewTransactions(data.date)}
          incomeLabel={AppConfig.strings.reports.assets}
          expenseLabel={AppConfig.strings.reports.liabilities}
          backgroundColor={theme.surface}
        />
      );
    },
    [dailyData, theme, targetCurrency, onViewTransactions],
  );

  const renderBarTooltip = useCallback(
    (index: number) => {
      const data = barChartData[index];
      if (!data) return null;

      return (
        <IncomeExpenseTooltipContent
          label={data.label}
          income={data.values[0] ?? 0}
          expense={data.values[1] ?? 0}
          currencyCode={targetCurrency}
          successColor={theme.success}
          errorColor={theme.error}
          onViewTransactions={() =>
            onViewTransactions(data.startDate, data.endDate, `Period: ${data.label}`)
          }
          incomeLabel={AppConfig.strings.reports.totalIncome}
          expenseLabel={AppConfig.strings.reports.totalExpense}
          backgroundColor={theme.surface}
        />
      );
    },
    [barChartData, theme, targetCurrency, onViewTransactions],
  );

  return (
    <>
      <ReportChartCard
        title={AppConfig.strings.reports.netWorthHistory}
        zIndex={selectedAreaIndex !== undefined ? 100 : 50}
        headerContent={
          <View style={styles.explanationHeader}>
            <ContextualExplanation
              title="Net worth history"
              meaning="Each point estimates what you owned and what you owed on that date. The chart starts with today's balances and works backward through recorded transactions."
              interpretation="Subtract what you owed from what you owned to get your net worth for that date."
              unit={targetCurrency}
              context={explanationContext}
              dataNotes={[
                'The chart uses current exchange rates to convert amounts to the report currency. Missing balances or rates can make the estimates less accurate.',
              ]}
              testID="report-net-worth-history-explanation"
            />
          </View>
        }
      >
        {wealthAreaSeries.some(series => series.length > 0) ? (
          <View style={styles.chartContainer}>
            <AreaChart
              series={wealthAreaSeries}
              height={WEALTH_CHART_HEIGHT}
              colors={[theme.success, theme.error]}
              width={chartWidth}
              onPress={setSelectedAreaIndex}
              selectedIndex={selectedAreaIndex}
              renderTooltipContent={renderAreaTooltip}
            />
          </View>
        ) : (
          <ReportChartEmptyState variant="centered" />
        )}
        <View style={styles.legendContainer}>
          <ChartLegendItem
            swatch="dot"
            color={theme.success}
            label={AppConfig.strings.reports.assets}
          />
          <ChartLegendItem
            swatch="dot"
            color={theme.error}
            label={AppConfig.strings.reports.liabilities}
          />
        </View>
      </ReportChartCard>

      <ReportChartCard
        title={AppConfig.strings.reports.dailyMomentum}
        headerContent={
          <View style={styles.explanationHeader}>
            <ContextualExplanation
              title="Daily momentum"
              meaning="Each pair of bars compares income and spending for a day or month in the selected dates. The amounts include income corrections and refunds."
              interpretation="Tap a bar to see the totals and open the transactions for those dates."
              unit={targetCurrency}
              context={explanationContext}
              dataNotes={[
                'The chart uses historical exchange rates to convert amounts to the report currency.',
              ]}
              testID="report-daily-momentum-explanation"
            />
          </View>
        }
      >
        <View style={styles.chartContainer}>
          <BarChart
            data={barChartData}
            currencyCode={targetCurrency}
            height={WEALTH_CHART_HEIGHT}
            width={chartWidth}
            onPress={setSelectedBarIndex}
            selectedIndex={selectedBarIndex}
            renderTooltipContent={renderBarTooltip}
          />
        </View>
      </ReportChartCard>
    </>
  );
}

const styles = StyleSheet.create({
  chartContainer: {
    marginTop: Spacing.sm,
  },
  explanationHeader: {
    marginLeft: Spacing.xs,
  },
  legendContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.xl,
    marginTop: Spacing.md,
  },
});
