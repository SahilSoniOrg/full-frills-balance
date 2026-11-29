import { DonutChart } from '@/src/components/charts/DonutChart';
import { MetricBreakdownRow } from '@/src/components/shared/MetricBreakdownRow';
import { AppText, PressScaleTouchable } from '@/src/components/core';
import { Spacing } from '@/src/constants';
import { AppConfig } from '@/src/constants/app-config';
import { REPORT_CHART_LAYOUT } from '@/src/constants/report-constants';
import { resolveThemeColor } from '@/src/design-system/utils';
import { ReportDrillDownKind, ReportLegendRow } from '@/src/features/reports/hooks/reportTabTypes';
import { useTheme } from '@/src/hooks/use-theme';
import { AccountId } from '@/src/types/ids';
import { StyleSheet, View } from 'react-native';

interface BreakdownDonutCardProps {
  donutData: { value: number; color: string; label: string }[];
  legendRows: ReportLegendRow[];
  totalCount: number;
  showExpansionButton: boolean;
  expanded: boolean;
  onToggleExpansion: () => void;
  onLegendRowPress: (accountIds: AccountId[], label?: string, kind?: ReportDrillDownKind) => void;
  drillDownKind: ReportDrillDownKind;
  currencyCode: string;
  donutSize?: number;
  donutStrokeWidth?: number;
}

const DEFAULT_DONUT_SIZE = REPORT_CHART_LAYOUT.donutSize;
const DEFAULT_DONUT_STROKE_WIDTH = REPORT_CHART_LAYOUT.donutStrokeWidth;

export function BreakdownDonutCard({
  donutData,
  legendRows,
  totalCount,
  showExpansionButton,
  expanded,
  onToggleExpansion,
  onLegendRowPress,
  drillDownKind,
  currencyCode,
  donutSize = DEFAULT_DONUT_SIZE,
  donutStrokeWidth = DEFAULT_DONUT_STROKE_WIDTH,
}: BreakdownDonutCardProps) {
  const { theme } = useTheme();

  return (
    <View style={styles.donutContainer}>
      <DonutChart data={donutData} size={donutSize} strokeWidth={donutStrokeWidth} />
      <View style={styles.legend}>
        {legendRows.map(row => (
          <MetricBreakdownRow
            key={row.id}
            density="legend"
            dotColor={resolveThemeColor(theme, row.color) || theme.border}
            label={row.accountName}
            amount={row.amount}
            currencyCode={currencyCode}
            moneyColor="primary"
            percentage={row.percentage}
            onPress={() => onLegendRowPress(row.accountIds, row.accountName, drillDownKind)}
          />
        ))}
        {showExpansionButton && (
          <PressScaleTouchable onPress={onToggleExpansion} style={styles.showMoreButton}>
            <AppText variant="caption" color="primary">
              {expanded
                ? AppConfig.strings.reports.showLess
                : AppConfig.strings.reports.showAll(totalCount)}
            </AppText>
          </PressScaleTouchable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  donutContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  legend: {
    flex: 1,
    marginLeft: Spacing.lg,
  },
  showMoreButton: {
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    marginTop: Spacing.sm,
  },
});
