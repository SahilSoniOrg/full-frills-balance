import { AppConfig } from '@/src/constants';
import { createLiveCopyProxy } from '@/src/constants/copy/copyTypes';
import type { HeatmapPoint } from '@/src/services/report-visualizations/types';

export const reportHeatmapPresentation = createLiveCopyProxy(() => ({
  spending: {
    title: AppConfig.strings.reports.spendingHeatmap,
    meaning: AppConfig.strings.reports.heatmap.spendingMeaning,
    interpretation: AppConfig.strings.reports.heatmap.spendingInterpretation,
  },
  calendar: {
    title: AppConfig.strings.reports.activityCalendar,
    meaning: AppConfig.strings.reports.heatmap.calendarMeaning,
    interpretation: AppConfig.strings.reports.heatmap.calendarInterpretation,
  },
}));

export function hasSpendingHeatmapData(points: readonly HeatmapPoint[]) {
  return points.some(point => point.value > 0);
}

export function hasCalendarHeatmapData(points: readonly HeatmapPoint[]) {
  return points.some(point => point.value !== 0 && point.timestamp !== undefined);
}
