import { AppConfig, getCopyCatalog, type CopyToneId } from '@/src/constants';
import type { Theme } from '@/src/constants/design-tokens';
import { Icon, type IconName } from '@/src/components/core';
import { resolveInsightSeverityPresentation } from '@/src/features/hub/helpers/insightSeverityChrome';

export type InsightDetailsRouteParams = {
  id?: string;
  message?: string;
  description?: string;
  suggestion?: string;
  severity?: string;
  amount?: string;
  currencyCode?: string;
  journalIds?: string;
};

export type InsightDetailsHeaderModel = {
  severityColor: string;
  severityLabel: string;
  iconName: IconName;
  message: string;
  /** Parsed amount for MoneyText; null when absent/invalid. */
  amount: number | null;
  currencyCode: string;
  description: string | null;
  suggestion: string;
  impactLabel: string;
  whyThisAppeared: string;
  recommendedActionLabel: string;
  basisText: string;
  transactionsTitle: string;
};

export function buildInsightDetailsHeader(
  params: InsightDetailsRouteParams,
  theme: Theme,
  copyTone?: CopyToneId,
): InsightDetailsHeaderModel {
  const { insightDetails: strings, triggeringTransactionsTitle } =
    getCopyCatalog(copyTone).ui.dashboard;
  const { color: severityColor, label: severityLabel } = resolveInsightSeverityPresentation(
    params.severity,
    theme,
    strings.severityLabel,
  );

  let amount: number | null = null;
  if (params.amount) {
    const parsed = Number(params.amount);
    if (Number.isFinite(parsed)) {
      amount = parsed;
    }
  }

  return {
    severityColor,
    severityLabel,
    iconName: params.id?.startsWith('sub_') ? Icon.Refresh : Icon.TrendingUp,
    message: params.message ?? '',
    amount,
    currencyCode: params.currencyCode ?? '',
    description: params.description ?? null,
    suggestion: params.suggestion ?? '',
    impactLabel: strings.impact,
    whyThisAppeared: strings.whyThisAppeared,
    recommendedActionLabel: strings.recommendedAction,
    basisText: strings.basisText(AppConfig.insights.lookbackDays),
    transactionsTitle: triggeringTransactionsTitle,
  };
}
