import { AppConfig, Spacing } from '@/src/constants';
import { BreakdownDonutCard } from '@/src/features/reports/components/BreakdownDonutCard';
import { ReportChartCard } from '@/src/components/charts/ReportChartCard';
import { ReportChartEmptyState } from '@/src/components/reports/ReportChartEmptyState';
import { ReportHeatmapCard } from '@/src/components/reports/ReportHeatmapCard';
import { ReportSpendingTabVm } from '@/src/features/reports/hooks/reportTabTypes';
import { formatDate } from '@/src/utils/dateFormatting';
import { StyleSheet } from 'react-native';

interface ReportSpendingSectionProps {
  vm: ReportSpendingTabVm;
  chartWidth: number;
  explanationScope: {
    periodLabel: string;
    accountScopeLabel: string;
    hasUnvaluedEntries: boolean;
  };
}

export function ReportSpendingSection({
  vm,
  chartWidth,
  explanationScope,
}: ReportSpendingSectionProps) {
  const {
    expenseViewState,
    expenseCategoryViewState,
    expandedExpenses,
    toggleExpenseExpansion,
    incomeCategoryViewState,
    spendingHeatmap,
    calendarHeatmap,
    onLegendRowPress,
    expandedExpenseCategories,
    toggleExpenseCategoryExpansion,
    expandedIncomeCategories,
    toggleIncomeCategoryExpansion,
    targetCurrency,
  } = vm;
  const explanationContext = [
    { label: 'Period', value: explanationScope.periodLabel },
    { label: 'Accounts', value: explanationScope.accountScopeLabel },
  ];
  const explanationDataNotes = [
    'Amounts use the report currency; historical exchange rates are used when needed.',
    ...(explanationScope.hasUnvaluedEntries
      ? ['Some transactions could not be valued or linked to report accounts and may be omitted.']
      : []),
  ];

  return (
    <>
      <ReportChartCard title={AppConfig.strings.reports.spendingByAccount}>
        {expenseViewState.hasData ? (
          <BreakdownDonutCard
            donutData={expenseViewState.donutData}
            legendRows={expenseViewState.legendRows}
            totalCount={expenseViewState.totalCount}
            showExpansionButton={expenseViewState.showExpansionButton}
            expanded={expandedExpenses}
            onToggleExpansion={toggleExpenseExpansion}
            onLegendRowPress={onLegendRowPress}
            drillDownKind="account"
            currencyCode={targetCurrency}
          />
        ) : (
          <ReportChartEmptyState variant="centered" />
        )}
      </ReportChartCard>

      <ReportChartCard
        title={AppConfig.strings.reports.spendingByCategory}
        testID="report-spending-by-category"
      >
        {expenseCategoryViewState.hasData ? (
          <BreakdownDonutCard
            donutData={expenseCategoryViewState.donutData}
            legendRows={expenseCategoryViewState.legendRows}
            totalCount={expenseCategoryViewState.totalCount}
            showExpansionButton={expenseCategoryViewState.showExpansionButton}
            expanded={expandedExpenseCategories}
            onToggleExpansion={toggleExpenseCategoryExpansion}
            onLegendRowPress={onLegendRowPress}
            drillDownKind="category"
            currencyCode={targetCurrency}
          />
        ) : (
          <ReportChartEmptyState variant="centered" />
        )}
      </ReportChartCard>

      <ReportChartCard
        title={AppConfig.strings.reports.incomeByCategory}
        testID="report-income-by-category"
      >
        {incomeCategoryViewState.hasData ? (
          <BreakdownDonutCard
            donutData={incomeCategoryViewState.donutData}
            legendRows={incomeCategoryViewState.legendRows}
            totalCount={incomeCategoryViewState.totalCount}
            showExpansionButton={incomeCategoryViewState.showExpansionButton}
            expanded={expandedIncomeCategories}
            onToggleExpansion={toggleIncomeCategoryExpansion}
            onLegendRowPress={onLegendRowPress}
            drillDownKind="category"
            currencyCode={targetCurrency}
          />
        ) : (
          <ReportChartEmptyState variant="centered" />
        )}
      </ReportChartCard>

      <ReportHeatmapCard
        kind="spending"
        points={spendingHeatmap}
        width={chartWidth}
        currency={targetCurrency}
        explanation={{
          unit: targetCurrency,
          context: explanationContext,
          dataNotes: explanationDataNotes,
          testID: 'report-spending-heatmap-explanation',
        }}
        explanationStyle={styles.explanationHeader}
        subtitleStyle={styles.chartSubtitle}
        emptyVariant="centered"
        onCellPress={vm.onHeatmapCellPress}
      />

      <ReportHeatmapCard
        kind="calendar"
        points={calendarHeatmap}
        width={chartWidth}
        currency={targetCurrency}
        explanation={{
          unit: targetCurrency,
          context: explanationContext,
          dataNotes: explanationDataNotes,
          testID: 'report-activity-calendar-explanation',
        }}
        explanationStyle={styles.explanationHeader}
        emptyVariant="centered"
        onCellPress={point => {
          if (point.timestamp === undefined) return;
          const periodEnd = point.periodEndTimestamp;
          const scopeLabel =
            periodEnd !== undefined &&
            new Date(point.timestamp).toDateString() !== new Date(periodEnd).toDateString()
              ? `Period: ${formatDate(point.timestamp)} – ${formatDate(periodEnd)}`
              : undefined;
          vm.onViewTransactions(point.timestamp, periodEnd, scopeLabel);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  chartSubtitle: {
    marginTop: Spacing.md,
    textAlign: 'center',
  },
  explanationHeader: { alignItems: 'flex-end', flex: 1 },
});
