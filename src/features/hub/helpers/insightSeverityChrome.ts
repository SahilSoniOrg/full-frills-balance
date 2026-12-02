import type { Theme } from '@/src/constants/design-tokens';
import type { ComponentVariant } from '@/src/design-system/variants';
import { resolveThemeColor } from '@/src/design-system/utils';

export type InsightSeverity = 'high' | 'medium' | 'low';

export type InsightSeverityLabels = {
  high: string;
  medium: string;
  low: string;
};

function normalizeInsightSeverity(severity: string | undefined): InsightSeverity {
  if (severity === 'high' || severity === 'medium' || severity === 'low') {
    return severity;
  }
  return 'low';
}

/**
 * Shared severity → color + label chrome for hub cards and insight details.
 * Pass the string namespace appropriate to each surface.
 */
export function resolveInsightSeverityPresentation(
  severity: string | undefined,
  theme: Theme,
  labels: InsightSeverityLabels,
) {
  const resolved = normalizeInsightSeverity(severity);
  const baseColor =
    resolved === 'high' ? theme.error : resolved === 'medium' ? theme.warning : theme.primary;
  const chipBg =
    resolved === 'high'
      ? theme.errorLight
      : resolved === 'medium'
        ? theme.warningLight
        : theme.primaryLight;
  const onChipBg =
    resolved === 'high'
      ? theme.onErrorLight
      : resolved === 'medium'
        ? theme.onWarningLight
        : theme.onPrimaryLight;
  const variant: ComponentVariant =
    resolved === 'high' ? 'error' : resolved === 'medium' ? 'warning' : 'primary';
  const color = resolveThemeColor(theme, baseColor) as string;

  return {
    color,
    chipBg,
    onChipBg,
    variant,
    label: labels[resolved],
  };
}
