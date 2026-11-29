import { AppConfig } from '@/src/constants';
import type { HeatmapPoint } from '@/src/services/report-visualizations/types';

export const reportHeatmapPresentation = {
  spending: {
    title: AppConfig.strings.reports.spendingHeatmap,
    meaning:
      'Each cell sums debit transaction amounts from selected income and expense accounts for one weekday and local hour. Weekdays run Monday to Sunday.',
    interpretation:
      'A darker cell means a larger total than lighter cells, scaled against the busiest cell. Color intensity is not linear and does not represent a transaction count.',
  },
  calendar: {
    title: AppConfig.strings.reports.activityCalendar,
    meaning:
      "Each cell shows a report history bucket's net expense after refunds. Short ranges use daily buckets; longer ranges use monthly totals plotted at the bucket start date.",
    interpretation:
      'Columns run Sunday to Saturday and rows mark calendar weeks. Darker cells mean higher net expense relative to the busiest cell; shading uses a square-root scale.',
  },
} as const;

export function hasSpendingHeatmapData(points: readonly HeatmapPoint[]) {
  return points.some(point => point.value > 0);
}

export function hasCalendarHeatmapData(points: readonly HeatmapPoint[]) {
  return points.some(point => point.value !== 0 && point.timestamp !== undefined);
}
