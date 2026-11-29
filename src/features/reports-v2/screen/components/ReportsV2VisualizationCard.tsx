import { CalendarHeatmap } from '@/src/components/charts/CalendarHeatmap';
import { HeatmapChart } from '@/src/components/charts/HeatmapChart';
import { ReportChartCard } from '@/src/components/charts/ReportChartCard';
import { AppText } from '@/src/components/core';
import { ContextualExplanation } from '@/src/components/shared/ContextualExplanation';
import { MoneyFlowWidget } from '@/src/components/reports/MoneyFlowWidget';
import { reportChartWidth } from '@/src/components/reports/reportChartWidth';
import {
  hasCalendarHeatmapData,
  hasSpendingHeatmapData,
  reportHeatmapPresentation,
} from '@/src/components/reports/heatmapPresentation';
import { AppConfig } from '@/src/constants';
import { getEndOfDay } from '@/src/domain/calendar/dateRanges';
import type {
  ReportTrendVisualization,
  ReportVisualization,
} from '@/src/services/reports-v2/types/result';
import { useWindowDimensions } from 'react-native';
import { ReportsV2TrendCard } from './ReportsV2TrendCard';
import { explanationContextItems, type ReportsV2ExplanationContext } from './reportExplanations';

function isTrendVisualization(
  visualization: ReportVisualization,
): visualization is ReportTrendVisualization {
  return (
    visualization.kind === 'LINE' ||
    visualization.kind === 'BAR' ||
    visualization.kind === 'STACKED_BAR' ||
    visualization.kind === 'WATERFALL'
  );
}

export function ReportsV2VisualizationCard({
  sectionId,
  visualization,
  context,
  dataNotes,
  onDrilldown,
  interactive,
}: {
  sectionId: string;
  visualization: ReportVisualization;
  context: ReportsV2ExplanationContext;
  dataNotes: readonly string[];
  onDrilldown: (input: {
    label: string;
    accountIds?: readonly string[];
    journalIds?: readonly string[];
    flowClassifications?: readonly ('EXPENSE' | 'REFUND')[];
    startDate?: number;
    endDate?: number;
  }) => void;
  interactive: boolean;
}) {
  const { width } = useWindowDimensions();
  const chartWidth = reportChartWidth(width);

  if (visualization.kind === 'SANKEY') {
    return (
      <MoneyFlowWidget
        sankeyData={visualization.data}
        currencyCode={context.currencyCode}
        chartWidth={chartWidth}
      />
    );
  }

  if (visualization.kind === 'HEATMAP' || visualization.kind === 'CALENDAR_HEATMAP') {
    const isCalendar = visualization.kind === 'CALENDAR_HEATMAP';
    const presentation = isCalendar
      ? reportHeatmapPresentation.calendar
      : reportHeatmapPresentation.spending;
    const title = presentation.title;
    const hasData = isCalendar
      ? hasCalendarHeatmapData(visualization.points)
      : hasSpendingHeatmapData(visualization.points);

    return (
      <ReportChartCard
        title={title}
        headerContent={
          <ContextualExplanation
            title={title}
            meaning={presentation.meaning}
            interpretation={presentation.interpretation}
            unit={context.currencyCode}
            context={explanationContextItems(context)}
            dataNotes={dataNotes}
            testID={`reports-v2-explain-${isCalendar ? 'calendar-heatmap' : 'spending-heatmap'}`}
          />
        }
      >
        {hasData ? (
          isCalendar ? (
            <CalendarHeatmap
              data={visualization.points}
              width={chartWidth}
              currency={visualization.currencyCode}
              onCellPress={
                interactive
                  ? point => {
                      if (point.timestamp === undefined) return;
                      const periodEnd = point.periodEndTimestamp ?? getEndOfDay(point.timestamp);
                      onDrilldown({
                        label: title,
                        startDate: point.timestamp,
                        endDate: periodEnd,
                        flowClassifications: ['EXPENSE', 'REFUND'],
                      });
                    }
                  : undefined
              }
            />
          ) : (
            <HeatmapChart
              data={visualization.points}
              width={chartWidth}
              currency={visualization.currencyCode}
              onCellPress={
                interactive
                  ? point =>
                      onDrilldown({
                        label: title,
                        journalIds: point.journalIds,
                      })
                  : undefined
              }
            />
          )
        ) : (
          <AppText variant="caption" color="secondary">
            {AppConfig.strings.reports.chartNoData}
          </AppText>
        )}
        {!isCalendar && hasData ? (
          <AppText variant="caption" color="secondary">
            {AppConfig.strings.reports.heatmapSubtitle}
          </AppText>
        ) : null}
        {isCalendar && hasData ? (
          <AppText variant="caption" color="secondary">
            Tap a nonzero cell to inspect transactions in that period.
          </AppText>
        ) : null}
      </ReportChartCard>
    );
  }

  if (!isTrendVisualization(visualization)) return null;
  return (
    <ReportsV2TrendCard
      sectionId={sectionId}
      visualization={visualization}
      context={context}
      dataNotes={dataNotes}
    />
  );
}
