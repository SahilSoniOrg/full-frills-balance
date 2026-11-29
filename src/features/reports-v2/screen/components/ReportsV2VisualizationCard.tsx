import { MoneyFlowWidget } from '@/src/components/reports/MoneyFlowWidget';
import { reportChartWidth } from '@/src/components/reports/reportChartWidth';
import { reportHeatmapPresentation } from '@/src/components/reports/heatmapPresentation';
import { ReportHeatmapCard } from '@/src/components/reports/ReportHeatmapCard';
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
    const kind = isCalendar ? 'calendar' : 'spending';
    const title = reportHeatmapPresentation[kind].title;
    const explanation = {
      unit: context.currencyCode,
      context: explanationContextItems(context),
      dataNotes,
      testID: `reports-v2-explain-${isCalendar ? 'calendar-heatmap' : 'spending-heatmap'}`,
    };
    return (
      <ReportHeatmapCard
        kind={kind}
        points={visualization.points}
        width={chartWidth}
        currency={visualization.currencyCode}
        explanation={explanation}
        subtitle={
          isCalendar ? 'Tap a nonzero cell to inspect transactions in that period.' : undefined
        }
        onCellPress={
          interactive
            ? point => {
                if (!isCalendar) {
                  onDrilldown({ label: title, journalIds: point.journalIds });
                  return;
                }
                if (point.timestamp === undefined) return;
                onDrilldown({
                  label: title,
                  startDate: point.timestamp,
                  endDate: point.periodEndTimestamp ?? getEndOfDay(point.timestamp),
                  flowClassifications: ['EXPENSE', 'REFUND'],
                });
              }
            : undefined
        }
      />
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
