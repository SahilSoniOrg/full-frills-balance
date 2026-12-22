import { getCopyCatalog } from '@/src/constants';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useInsightPatterns, useDismissedInsightPatterns } from '@/src/hooks/useInsightPatterns';
import { useSupplementalInsights } from '@/src/hooks/useSupplementalInsights';
import { useRequiredWork, type RequiredWork } from '@/src/hooks/useRequiredWork';
import { useUnreadSmsCount } from '@/src/hooks/useUnreadSmsCount';
import { analytics } from '@/src/services/analytics';
import { insightService } from '@/src/services/insight/InsightService';
import type { Insight } from '@/src/services/insight/insightTypes';
import { journalBalanceInsightService } from '@/src/services/integrity';
import { logger } from '@/src/services/observability/logger';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { updateInsightService } from '@/src/services/update/updateInsightService';
import { cloudBackupInsightService } from '@/src/services/sync/cloudBackupInsightService';
import { appUpdateService } from '@/src/services/update/appUpdateService';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

type HubTab = 'active' | 'dismissed';

export interface HubViewModel {
  activeTab: HubTab;
  setActiveTab: (tab: HubTab) => void;
  tabOptions: { id: HubTab; label: string; badge: number }[];
  activeInsights: Insight[];
  dismissedInsights: Insight[];
  /** True until the visible tab's insight observable emits once. */
  isInsightsLoading: boolean;
  insightsError?: Error | null;
  retryInsights?: () => void;
  unreadSmsCount: number;
  requiredWork?: RequiredWork;
  currencyCode: string;
  strings: ReturnType<typeof getCopyCatalog>['ui']['dashboard']['hub'];
  dismissInsight: (id: string) => Promise<void>;
  restoreInsight: (id: string) => Promise<void>;
  onOpenInbox: () => void;
  onOpenInsight: (insight: Insight) => void;
  onCreateEmergencyAccount: () => void;
}

export function useHubViewModel(): HubViewModel {
  const { copyTone } = useCopyTone();
  const hubStrings = getCopyCatalog(copyTone).ui.dashboard.hub;
  const { workplaceId, defaultCurrencyCode } = useWorkplace();
  const [activeTab, setActiveTabState] = useState<HubTab>('active');

  const setActiveTab = useCallback((tab: HubTab) => {
    setActiveTabState(tab);
    analytics.trackFeatureUsage('hub', 'change_tab', { tab });
  }, []);

  const {
    data: activeInsights,
    isLoading: isActiveInsightsLoading,
    error: activeInsightsError,
    retry: retryActiveInsights,
  } = useInsightPatterns(workplaceId);
  const {
    data: dismissedInsights,
    isLoading: isDismissedInsightsLoading,
    error: dismissedInsightsError,
    retry: retryDismissedInsights,
  } = useDismissedInsightPatterns(workplaceId);
  const supplementalInsights = useSupplementalInsights(workplaceId);
  const dismissedSupplementalInsights = useSupplementalInsights(workplaceId, true);
  const { data: unreadSmsCount } = useUnreadSmsCount(workplaceId);
  const requiredWork = useRequiredWork(workplaceId);

  useFocusEffect(
    useCallback(() => {
      if (journalBalanceInsightService.hasIssues(workplaceId)) {
        void journalBalanceInsightService.refresh(workplaceId, 'hub').catch(error => {
          logger.warn('[Hub] Journal balance refresh failed', { error });
        });
      }
    }, [workplaceId]),
  );

  const dismissInsight = useCallback(
    async (id: string) => {
      if (supplementalInsights.some(insight => insight.id === id)) {
        try {
          const service =
            supplementalInsights.find(insight => insight.id === id)?.type === 'cloud-backup'
              ? cloudBackupInsightService
              : updateInsightService;
          await service.dismiss(workplaceId, id);
        } catch (error) {
          logger.warn('[Hub] Failed to dismiss insight', { error, id });
          showErrorAlert(error, 'Failed to dismiss insight');
        }
        return;
      }
      analytics.trackFeatureUsage('hub', 'dismiss_insight', { pattern_id: id });
      try {
        await insightService.dismissPattern(workplaceId, id);
      } catch (error) {
        logger.warn('[Hub] Failed to dismiss insight', { error, id });
        showErrorAlert(error, 'Failed to dismiss insight');
      }
    },
    [supplementalInsights, workplaceId],
  );

  const restoreInsight = useCallback(
    async (id: string) => {
      if (dismissedSupplementalInsights.some(insight => insight.id === id)) {
        try {
          const service =
            dismissedSupplementalInsights.find(insight => insight.id === id)?.type ===
            'cloud-backup'
              ? cloudBackupInsightService
              : updateInsightService;
          await service.restore(workplaceId, id);
        } catch (error) {
          logger.warn('[Hub] Failed to restore insight', { error, id });
          showErrorAlert(error, 'Failed to restore insight');
        }
        return;
      }
      analytics.trackFeatureUsage('hub', 'restore_insight', { pattern_id: id });
      try {
        await insightService.undismissPattern(workplaceId, id);
      } catch (error) {
        logger.warn('[Hub] Failed to restore insight', { error, id });
        showErrorAlert(error, 'Failed to restore insight');
      }
    },
    [dismissedSupplementalInsights, workplaceId],
  );

  const onOpenInbox = useCallback(() => {
    AppNavigation.toTransactionInbox();
  }, []);

  const onOpenInsight = useCallback(
    (insight: Insight) => {
      if (insight.type === 'cloud-backup') {
        AppNavigation.toCloudAccount({ publishWorkplaceId: workplaceId });
        return;
      }
      if (insight.type === 'app-update') {
        void appUpdateService.update();
        return;
      }
      if (insight.type === 'unbalanced-journals') {
        analytics.track('entrypoint_selected', {
          screen: 'hub',
          entrypoint: 'notification',
          target: 'journal_balance_review',
        });
        AppNavigation.toJournalBalanceReview();
        return;
      }
      AppNavigation.toInsightDetails({
        id: insight.id,
        message: insight.message,
        description: insight.description,
        suggestion: insight.suggestion,
        journalIds: insight.journalIds,
        severity: insight.severity,
        amount: insight.amount,
        currencyCode: insight.currencyCode,
      });
    },
    [workplaceId],
  );

  const onCreateEmergencyAccount = useCallback(() => {
    AppNavigation.toAccountCreation('ASSET');
  }, []);

  const combinedActiveInsights = useMemo(
    () => [...(activeInsights ?? []), ...supplementalInsights],
    [activeInsights, supplementalInsights],
  );
  const combinedDismissedInsights = useMemo(
    () => [...(dismissedInsights ?? []), ...dismissedSupplementalInsights],
    [dismissedInsights, dismissedSupplementalInsights],
  );

  const tabOptions = useMemo(
    () => [
      {
        id: 'active' as const,
        label: hubStrings.activeTab,
        badge: requiredWork.taskCount + combinedActiveInsights.length,
      },
      {
        id: 'dismissed' as const,
        label: hubStrings.dismissedTab,
        badge: combinedDismissedInsights.length,
      },
    ],
    [
      hubStrings,
      requiredWork.taskCount,
      combinedActiveInsights.length,
      combinedDismissedInsights.length,
    ],
  );

  return {
    activeTab,
    setActiveTab,
    tabOptions,
    activeInsights: combinedActiveInsights,
    dismissedInsights: combinedDismissedInsights,
    isInsightsLoading:
      activeTab === 'active' ? isActiveInsightsLoading : isDismissedInsightsLoading,
    insightsError: activeTab === 'active' ? activeInsightsError : dismissedInsightsError,
    retryInsights: activeTab === 'active' ? retryActiveInsights : retryDismissedInsights,
    unreadSmsCount: unreadSmsCount ?? 0,
    requiredWork,
    currencyCode: defaultCurrencyCode,
    strings: hubStrings,
    dismissInsight,
    restoreInsight,
    onOpenInbox,
    onOpenInsight,
    onCreateEmergencyAccount,
  };
}
