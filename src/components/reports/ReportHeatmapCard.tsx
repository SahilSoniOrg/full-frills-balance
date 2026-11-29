import { CalendarHeatmap } from '@/src/components/charts/CalendarHeatmap';
import { HeatmapChart } from '@/src/components/charts/HeatmapChart';
import { ReportChartCard } from '@/src/components/charts/ReportChartCard';
import { AppText } from '@/src/components/core/AppText';
import { ContextualExplanation } from '@/src/components/shared/ContextualExplanation';
import { AppConfig } from '@/src/constants';
import type { HeatmapPoint } from '@/src/services/report-visualizations/types';
import type { ComponentProps } from 'react';
import { View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import {
  hasCalendarHeatmapData,
  hasSpendingHeatmapData,
  reportHeatmapPresentation,
} from './heatmapPresentation';
import { ReportChartEmptyState } from './ReportChartEmptyState';

type ReportHeatmapCardProps = {
  kind: keyof typeof reportHeatmapPresentation;
  points: readonly HeatmapPoint[];
  width: number;
  currency: string;
  explanation: Pick<
    ComponentProps<typeof ContextualExplanation>,
    'unit' | 'context' | 'dataNotes' | 'testID'
  >;
  explanationStyle?: StyleProp<ViewStyle>;
  subtitle?: string;
  subtitleStyle?: StyleProp<TextStyle>;
  emptyVariant?: 'compact' | 'centered';
  onCellPress?: (point: HeatmapPoint) => void;
};

export function ReportHeatmapCard({
  kind,
  points,
  width,
  currency,
  explanation,
  explanationStyle,
  subtitle = kind === 'spending' ? AppConfig.strings.reports.heatmapSubtitle : undefined,
  subtitleStyle,
  emptyVariant = 'compact',
  onCellPress,
}: ReportHeatmapCardProps) {
  const presentation = reportHeatmapPresentation[kind];
  const explanationButton = <ContextualExplanation {...presentation} {...explanation} />;
  const isCalendar = kind === 'calendar';
  const Chart = isCalendar ? CalendarHeatmap : HeatmapChart;
  const hasData = isCalendar ? hasCalendarHeatmapData(points) : hasSpendingHeatmapData(points);

  return (
    <ReportChartCard
      title={presentation.title}
      headerContent={
        explanationStyle ? (
          <View style={explanationStyle}>{explanationButton}</View>
        ) : (
          explanationButton
        )
      }
    >
      {hasData ? (
        <>
          <Chart data={points} width={width} currency={currency} onCellPress={onCellPress} />
          {subtitle ? (
            <AppText variant="caption" color="secondary" style={subtitleStyle}>
              {subtitle}
            </AppText>
          ) : null}
        </>
      ) : (
        <ReportChartEmptyState variant={emptyVariant} />
      )}
    </ReportChartCard>
  );
}
