import { ScreenWithChrome } from '@/src/components/layout';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { FilterDisclosure } from '@/src/components/filters/FilterDisclosure';
import { AppConfig, Size, Spacing } from '@/src/constants';
import { Box } from '@/src/design-system';
import { AppTabs, ErrorStateView, Icon, type TabOption } from '@/src/components/core';
import { MultiAccountPickerModal } from '@/src/components/account-selection';
import { DateRangePicker } from '@/src/components/filters/DateRangePicker';
import { ReportOverviewSection } from '@/src/features/reports/components/sections/ReportOverviewSection';
import { ReportSpendingSection } from '@/src/features/reports/components/sections/ReportSpendingSection';
import { ReportWealthSection } from '@/src/features/reports/components/sections/ReportWealthSection';
import { ReportTab } from '@/src/features/reports/hooks/reportTabTypes';
import { ReportsViewModel } from '@/src/features/reports/hooks/useReportsViewModel';
import { useTheme } from '@/src/hooks/use-theme';
import { RefreshControl, StyleSheet, useWindowDimensions } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useCallback, useState } from 'react';
import { reportChartWidth } from '@/src/components/reports/reportChartWidth';
import { IncompleteFxWarning } from '@/src/components/shared/IncompleteFxWarning';
import { showIncompleteFxDetails } from '@/src/services/currency/incompleteFxDetails';

interface ReportsViewProps {
  vm: ReportsViewModel;
  chrome: ScreenNavChrome;
}

export function ReportsView({ vm, chrome }: ReportsViewProps) {
  const { theme } = useTheme();
  const reportTabs: readonly TabOption<ReportTab>[] = [
    { id: 'OVERVIEW', label: AppConfig.strings.reports.tabs.overview },
    { id: 'SPENDING', label: AppConfig.strings.reports.tabs.spending },
    { id: 'WEALTH', label: AppConfig.strings.reports.tabs.wealth },
  ];
  const {
    filters,
    activeTab,
    setActiveTab,
    loading,
    hasError,
    hasUnvaluedEntries,
    overview,
    spending,
    wealth,
  } = vm;
  const [areFiltersExpanded, setAreFiltersExpanded] = useState(false);

  const { width } = useWindowDimensions();
  const CHART_WIDTH = reportChartWidth(width);
  const toggleFilters = useCallback(() => setAreFiltersExpanded(expanded => !expanded), []);
  const accountLabel =
    filters.accountIds.length === 0
      ? AppConfig.strings.reports.allAccounts
      : AppConfig.strings.reports.accountCount(filters.accountIds.length);

  return (
    <ScreenWithChrome chrome={chrome} scrollable={false}>
      <Box padding="lg" paddingVertical="md" flex={1}>
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={filters.onRefresh}
              tintColor={theme.primary}
            />
          }
        >
          <FilterDisclosure
            isExpanded={areFiltersExpanded}
            onToggle={toggleFilters}
            collapsedTitle={AppConfig.strings.reports.filtersTitle}
            collapsedDetails={`${filters.dateLabel} · ${accountLabel}`}
            groups={[
              {
                label: 'Period',
                chip: {
                  label: filters.dateLabel,
                  icon: Icon.Calendar,
                  isActive: true,
                  onPress: filters.onOpenDatePicker,
                  testID: 'reports-date-filter',
                },
              },
              {
                label: 'Accounts',
                chip: {
                  label: accountLabel,
                  icon: Icon.Wallet,
                  isActive: filters.accountIds.length > 0,
                  onPress: filters.onOpenAccountPicker,
                  testID: 'reports-account-filter',
                },
              },
            ]}
            testID="reports-filters-toggle"
          />
          <AppTabs
            options={reportTabs}
            value={activeTab}
            onChange={setActiveTab}
            testID="report-tabs"
          />
          {hasUnvaluedEntries && activeTab !== 'WEALTH' ? (
            <IncompleteFxWarning
              testID="reports-incomplete-fx-warning"
              message={AppConfig.strings.reports.incompleteFxWarning}
              onPress={() =>
                showIncompleteFxDetails({
                  context: 'reports',
                  currencyCode: overview.targetCurrency,
                })
              }
            />
          ) : null}
          {hasError && !loading ? (
            <ErrorStateView
              variant="inline"
              message={AppConfig.strings.reports.loadError}
              onRetry={filters.onRefresh}
            />
          ) : null}
          {activeTab === 'OVERVIEW' && (
            <ReportOverviewSection vm={overview} chartWidth={CHART_WIDTH} />
          )}
          {activeTab === 'SPENDING' && (
            <ReportSpendingSection
              vm={spending}
              chartWidth={CHART_WIDTH}
              explanationScope={{
                periodLabel: filters.dateLabel,
                accountScopeLabel: accountLabel,
                hasUnvaluedEntries,
              }}
            />
          )}
          {activeTab === 'WEALTH' && (
            <ReportWealthSection
              vm={wealth}
              chartWidth={CHART_WIDTH}
              explanationScope={{
                periodLabel: filters.dateLabel,
                accountScopeLabel: accountLabel,
              }}
            />
          )}
        </ScrollView>
      </Box>
      <DateRangePicker
        visible={filters.showDatePicker}
        onClose={filters.onCloseDatePicker}
        onSelect={filters.onDateSelect}
        currentFilter={filters.periodFilter}
      />
      <MultiAccountPickerModal
        visible={filters.showAccountPicker}
        onClose={filters.onCloseAccountPicker}
        onSelect={filters.onAccountSelect}
        accounts={filters.accounts}
        selectedIds={filters.accountIds}
        title={AppConfig.strings.reports.filterByAccounts}
      />
    </ScreenWithChrome>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: Size.xxl * 2,
    gap: Spacing.xl,
  },
});
