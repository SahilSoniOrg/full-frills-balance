import { AppButton, Icon } from '@/src/components/core';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { ScreenSectionHeader } from '@/src/components/shared/ScreenSectionHeader';
import { JournalEntryListView } from '@/src/components/journal/JournalEntryListView';
import type { JournalEntryListRef } from '@/src/components/journal/JournalEntryListView';
import { ScreenWithChrome } from '@/src/components/layout';
import type { TabScreenChrome } from '@/src/components/layout/screenChrome';
import { Layout, Spacing } from '@/src/constants';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { useWorkplaceAccessMap } from '@/src/contexts/WorkplaceAccessContext';
import { ownerAccessCopy } from '@/src/constants/copy/domains/ownerAccessCopy';
import { Box } from '@/src/design-system';
import { DashboardViewModel } from '@/src/features/dashboard/hooks/useDashboardViewModel';
import type {
  SafeToSpendDashboard,
  SafeToSpendProjection,
} from '@/src/services/simulation/safeToSpendDashboardProjection';
import type { AccountFields } from '@/src/types/plainDtos';
import { useDashboardFeatureActions } from '@/src/features/dashboard/hooks/useDashboardFeatureActions';
import { mapSafeToSpendViewModel } from '@/src/features/dashboard/mappers/SafeToSpendMapper';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import {
  useGlobalSyncStatus,
  useWorkplaceSyncStatus,
  retrySyncStatusObservation,
} from '@/src/hooks/useSyncStatus';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { isSyncError, workplaceSyncWorker } from '@/src/services/sync';
import React, { useCallback, useMemo } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import { PlannedPaymentsSection } from '@/src/features/dashboard/components/PlannedPaymentsSection';
import { JournalListModals } from '@/src/features/journal';
import { SafeToSpendCard } from './SafeToSpendCard';
import { SafeToSpendExplanationModal } from './SafeToSpendExplanationModal';
import { SafeToSpendLegendModal } from './SafeToSpendLegendModal';

function RecoveryBanner({ count }: { count: number }) {
  const [later, setLater] = React.useState(false);
  const strings = SYNC_CONFLICTS_STRINGS;
  return (
    <Box marginBottom="md" gap="xs">
      <NoticeBanner
        tone="info"
        icon={Icon.Info}
        testID="dashboard-recovery-banner"
        title={later ? undefined : strings.reconnectTitle}
        message={later ? strings.recoveryCount(count) : strings.recoveryBody(count)}
        action={
          later ? (
            <AppButton
              variant="secondary"
              size="sm"
              onPress={() => AppNavigation.toSyncConflicts()}
            >
              {strings.reviewChanges}
            </AppButton>
          ) : undefined
        }
      />
      {!later && (
        <Box flexDirection="row" gap="sm" flexWrap="wrap">
          <AppButton size="sm" onPress={() => AppNavigation.toSyncConflicts()}>
            {strings.reviewChanges}
          </AppButton>
          <AppButton size="sm" variant="secondary" onPress={() => setLater(true)}>
            {strings.later}
          </AppButton>
        </Box>
      )}
    </Box>
  );
}

const EMPTY_REPORT: SafeToSpendDashboard['report'] = {
  allFlows: [],
  liabilities: {
    total: 0,
    totalCreditCard: 0,
    totalOther: 0,
    committed: 0,
    committedCreditCard: 0,
    committedOther: 0,
  },
  budget: { currentMonthRemaining: 0, nextMonthProjected: 0, nextMonthDays: 0 },
  summary: {
    firstMajorInflowDay: null,
    totalFutureInflow: 0,
    totalPlannedOutflow: 0,
    totalCommittedPlanned: 0,
  },
};
const EMPTY_PROJECTION: SafeToSpendProjection = {
  history: [],
  projection: [],
  safeDaysCount: null,
  safeToSpend: 0,
};
const EMPTY_ACCOUNT_MAP = new Map<string, AccountFields>();

export function DashboardScreenView({
  hasCompletedOnboarding,
  recentJournalEntries,
  plannedOccurrences,
  safeToSpendData,
  safeToSpendDetailsReady,
  journalSectionTitle,
  listRef,
  explanationModalState,
  legendModalState,
  showSafeToSpendChart,
  chrome,
}: DashboardViewModel & {
  listRef?: React.RefObject<JournalEntryListRef | null>;
  chrome: TabScreenChrome;
}) {
  const { copyTone } = useCopyTone();
  const activeWorkplaceId = useOptionalWorkplace()?.workplaceId;
  const accessMap = useWorkplaceAccessMap();
  const activeAccess = activeWorkplaceId ? accessMap.get(activeWorkplaceId) : undefined;
  const syncStatus = useWorkplaceSyncStatus(activeWorkplaceId);
  const syncObservation = useGlobalSyncStatus().observation;
  const fullSafeToSpendData =
    safeToSpendDetailsReady && safeToSpendData && !('snapshotKind' in safeToSpendData)
      ? safeToSpendData
      : null;
  const displayReport = React.useMemo<SafeToSpendDashboard['report']>(
    () =>
      fullSafeToSpendData
        ? fullSafeToSpendData.report
        : safeToSpendData
          ? { ...safeToSpendData.report, allFlows: [] }
          : EMPTY_REPORT,
    [fullSafeToSpendData, safeToSpendData],
  );

  const uiState = React.useMemo(
    () => ({
      isInfoVisible: explanationModalState.visible,
      setInfoVisible: explanationModalState.setVisible,
      expandedSection: explanationModalState.expandedSection,
      setExpandedSection: explanationModalState.setExpandedSection,
      selectedLegendItem: legendModalState.selectedItem,
      setSelectedLegendItem: legendModalState.setSelectedItem,
    }),
    [
      explanationModalState.visible,
      explanationModalState.setVisible,
      explanationModalState.expandedSection,
      explanationModalState.setExpandedSection,
      legendModalState.selectedItem,
      legendModalState.setSelectedItem,
    ],
  );

  const { trackInfoVisible, trackSectionExpanded, trackLegendPressed } =
    useDashboardFeatureActions();
  const currencyCode = safeToSpendData?.currencyCode ?? '';
  const propsIsLoading = !safeToSpendData;

  const viewModel = useMemo(
    () =>
      mapSafeToSpendViewModel(
        {
          summary: safeToSpendData?.summary ?? {
            safeToSpend: 0,
            shortfall: 0,
            trajectoryMinBalance: 0,
            safeDaysCount: null,
            totalFutureInflow: 0,
            totalPlannedOutflow: 0,
            totalCommittedPlanned: 0,
            firstMajorInflowDay: null,
          },
          explanation: safeToSpendData?.explanation,
          asOf: safeToSpendData?.asOf,
          generatedAt: safeToSpendData?.generatedAt,
          quality: safeToSpendData?.quality,
          staleReason: safeToSpendData?.staleReason,
          latestActiveJournalAt: safeToSpendData?.latestActiveJournalAt,
          accountFreshness: safeToSpendData?.accountFreshness,
          snapshotAgeMs: safeToSpendData?.snapshotAgeMs,
          totalLiquidAssets: safeToSpendData?.totalLiquidAssets ?? 0,
          report: displayReport,
          accountSummaries: safeToSpendData?.accountSummaries ?? [],
          liquidAssetSubtypes: safeToSpendData?.liquidAssetSubtypes ?? [],
          accountMap: fullSafeToSpendData?.accountMap ?? EMPTY_ACCOUNT_MAP,
          safeToSpendDays: safeToSpendData?.safeToSpendDays ?? 0,
          hasUnvaluedEntries: safeToSpendData?.hasUnvaluedEntries ?? false,
          unvaluedStartingBalances: safeToSpendData?.unvaluedStartingBalances,
        },
        { isLoading: propsIsLoading, currencyCode, copyTone },
      ),
    [
      safeToSpendData,
      displayReport,
      fullSafeToSpendData?.accountMap,
      propsIsLoading,
      currencyCode,
      copyTone,
    ],
  );

  const handleSetInfoVisible = useCallback(
    (v: boolean) => {
      uiState.setInfoVisible(v);
      trackInfoVisible(v, viewModel.isOverCommitted);
    },
    [uiState, trackInfoVisible, viewModel.isOverCommitted],
  );

  const handleSetExpandedSection = useCallback(
    (s: 'assets' | 'income' | 'committed' | 'debts' | null) => {
      uiState.setExpandedSection(s);
      if (s) trackSectionExpanded(s);
    },
    [uiState, trackSectionExpanded],
  );

  const handleSetSelectedLegendItem = useCallback(
    (i: 'safe' | 'committed' | 'debts' | null) => {
      uiState.setSelectedLegendItem(i);
      if (i) trackLegendPressed(i);
    },
    [uiState, trackLegendPressed],
  );

  const safeToSpendViewModel = {
    ...viewModel,
    isInfoVisible: uiState.isInfoVisible,
    setInfoVisible: handleSetInfoVisible,
    expandedSection: uiState.expandedSection,
    setExpandedSection: handleSetExpandedSection,
    selectedLegendItem: uiState.selectedLegendItem,
    setSelectedLegendItem: handleSetSelectedLegendItem,
  };

  if (!hasCompletedOnboarding) {
    return null;
  }

  const {
    items,
    isLoading,
    isLoadingMore,
    loadingMoreText,
    emptyTitle,
    emptySubtitle,
    onEndReached,
    selectedIds,
    isSelectionModeActive,
    onLongPressItem,
  } = recentJournalEntries;

  return (
    <ScreenWithChrome testID="dashboard-screen" edges={['top']} chrome={chrome}>
      <View style={styles.container}>
        <JournalEntryListView
          ref={listRef}
          items={items}
          isLoading={isLoading}
          isLoadingMore={isLoadingMore}
          error={recentJournalEntries.error}
          retry={recentJournalEntries.retry}
          loadingMoreText={loadingMoreText}
          emptyTitle={emptyTitle}
          emptySubtitle={emptySubtitle}
          onEndReached={onEndReached}
          selectedIds={selectedIds}
          onLongPressItem={onLongPressItem}
          isSelectionModeActive={isSelectionModeActive}
          onExitSelectionMode={chrome.selection?.exitSelectionMode}
          contentContainerStyle={styles.listContent}
          style={styles.feed}
          ListHeaderComponent={
            <View style={{ zIndex: 10 }}>
              {syncObservation === 'error' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={syncProjectionCopy().unavailable}
                    message={CLOUD_ACCOUNT_STRINGS.error}
                    action={
                      <AppButton variant="secondary" size="sm" onPress={retrySyncStatusObservation}>
                        {syncProjectionCopy().retry}
                      </AppButton>
                    }
                    testID="dashboard-sync-observation-error"
                  />
                </Box>
              ) : syncStatus?.health === 'conflicted' && syncStatus.recoveryCount ? (
                <RecoveryBanner key={activeWorkplaceId} count={syncStatus.recoveryCount} />
              ) : syncStatus?.health === 'conflicted' ||
                syncStatus?.health === 'validation_failed' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={SYNC_CONFLICTS_STRINGS.reviewRowSubtitleOpen(syncStatus.totalIssueCount)}
                    message={
                      syncStatus.failedValidationCount > 0
                        ? CLOUD_ACCOUNT_STRINGS.syncValidationNotice(
                            syncStatus.failedValidationCount,
                          )
                        : CLOUD_ACCOUNT_STRINGS.dashboardConflictsBody
                    }
                    action={
                      <AppButton
                        variant="secondary"
                        size="sm"
                        onPress={() => AppNavigation.toSyncConflicts()}
                      >
                        {CLOUD_ACCOUNT_STRINGS.dashboardReviewAction}
                      </AppButton>
                    }
                    testID="dashboard-sync-conflicts-banner"
                  />
                </Box>
              ) : syncStatus?.health === 'installation_revoked' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={SYNC_CONFLICTS_STRINGS.removedTitle}
                    message={SYNC_CONFLICTS_STRINGS.removedBody}
                    testID="dashboard-sync-revoked-banner"
                  />
                </Box>
              ) : syncStatus?.health === 'owner_unknown' || activeAccess === 'owner_unknown' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={syncProjectionCopy().ownerUnknown}
                    message={ownerAccessCopy().ownerUnknown}
                    action={
                      <AppButton
                        variant="secondary"
                        size="sm"
                        onPress={() => AppNavigation.toManageSpaces()}
                      >
                        {CLOUD_ACCOUNT_STRINGS.dashboardReviewAction}
                      </AppButton>
                    }
                    testID="dashboard-sync-owner-unknown-banner"
                  />
                </Box>
              ) : activeAccess === 'account_mismatch' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={CLOUD_ACCOUNT_STRINGS.authRequiredToSync}
                    message={ownerAccessCopy().accountMismatch}
                    action={
                      <AppButton
                        variant="secondary"
                        size="sm"
                        onPress={() => AppNavigation.toManageSpaces()}
                      >
                        {CLOUD_ACCOUNT_STRINGS.dashboardReviewAction}
                      </AppButton>
                    }
                    testID="dashboard-sync-account-mismatch-banner"
                  />
                </Box>
              ) : syncStatus?.health === 'auth_required' ||
                (syncStatus?.isSynced && activeAccess === 'signed_out') ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={CLOUD_ACCOUNT_STRINGS.dashboardAuthTitle}
                    message={CLOUD_ACCOUNT_STRINGS.dashboardAuthBody}
                    action={
                      <AppButton
                        variant="secondary"
                        size="sm"
                        onPress={() => AppNavigation.toCloudAccount()}
                      >
                        {CLOUD_ACCOUNT_STRINGS.dashboardSignInAction}
                      </AppButton>
                    }
                    testID="dashboard-sync-auth-banner"
                  />
                </Box>
              ) : syncStatus?.health === 'error' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={CLOUD_ACCOUNT_STRINGS.dashboardErrorTitle}
                    message={CLOUD_ACCOUNT_STRINGS.error}
                    action={
                      activeWorkplaceId ? (
                        <AppButton
                          variant="secondary"
                          size="sm"
                          loading={syncStatus.isSyncing}
                          onPress={() => {
                            void workplaceSyncWorker
                              .syncNow(activeWorkplaceId)
                              .then(result => {
                                if (
                                  result.skippedReason ||
                                  result.errorMessage ||
                                  result.retryRequested
                                ) {
                                  Alert.alert(
                                    CLOUD_ACCOUNT_STRINGS.dashboardErrorTitle,
                                    result.skippedReason === 'installation_revoked'
                                      ? CLOUD_ACCOUNT_STRINGS.installationRevokedError
                                      : syncProjectionCopy().retryFailed,
                                  );
                                }
                              })
                              .catch(cause => {
                                Alert.alert(
                                  CLOUD_ACCOUNT_STRINGS.dashboardErrorTitle,
                                  isSyncError(cause, 'installation_revoked')
                                    ? CLOUD_ACCOUNT_STRINGS.installationRevokedError
                                    : syncProjectionCopy().retryFailed,
                                );
                              });
                          }}
                        >
                          {CLOUD_ACCOUNT_STRINGS.dashboardRetryAction}
                        </AppButton>
                      ) : undefined
                    }
                    testID="dashboard-sync-error-banner"
                  />
                </Box>
              ) : syncStatus?.health === 'deletion_pending' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel}
                    message={
                      syncStatus.cloudDeletionExpiresAt
                        ? CLOUD_ACCOUNT_STRINGS.deletionPendingBanner(
                            new Date(syncStatus.cloudDeletionExpiresAt).toLocaleDateString(),
                          )
                        : CLOUD_ACCOUNT_STRINGS.deletionPendingBannerNoDate
                    }
                    action={
                      <AppButton
                        variant="secondary"
                        size="sm"
                        onPress={() => AppNavigation.toWorkplaceManagement()}
                      >
                        {CLOUD_ACCOUNT_STRINGS.dashboardReviewAction}
                      </AppButton>
                    }
                    testID="dashboard-sync-deletion-pending-banner"
                  />
                </Box>
              ) : syncStatus?.health === 'cloud_expired' ? (
                <Box marginBottom="md">
                  <NoticeBanner
                    tone="warning"
                    icon={Icon.Alert}
                    title={CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel}
                    message={CLOUD_ACCOUNT_STRINGS.cloudExpiredBanner}
                    action={
                      <AppButton
                        variant="secondary"
                        size="sm"
                        onPress={() => AppNavigation.toWorkplaceManagement()}
                      >
                        {CLOUD_ACCOUNT_STRINGS.dashboardReviewAction}
                      </AppButton>
                    }
                    testID="dashboard-sync-expired-banner"
                  />
                </Box>
              ) : null}
              <View style={{ zIndex: 10 }}>
                <SafeToSpendCard
                  projection={safeToSpendData?.projection ?? EMPTY_PROJECTION}
                  viewModel={safeToSpendViewModel}
                  onInfoPress={() => safeToSpendViewModel.setInfoVisible(true)}
                  onLegendPress={safeToSpendViewModel.setSelectedLegendItem}
                  isLoading={!safeToSpendData}
                  detailsReady={safeToSpendDetailsReady && safeToSpendData?.quality === 'ready'}
                  showChart={showSafeToSpendChart}
                />
              </View>
              <View style={{ zIndex: 1 }}>
                <PlannedPaymentsSection
                  items={plannedOccurrences.items}
                  onItemPress={plannedOccurrences.onItemPress}
                />
              </View>
              <Box paddingVertical="lg">
                <ScreenSectionHeader title={journalSectionTitle} />
              </Box>
            </View>
          }
        />

        <SafeToSpendExplanationModal
          visible={uiState.isInfoVisible}
          onClose={() => uiState.setInfoVisible(false)}
          expandedSection={uiState.expandedSection}
          setExpandedSection={uiState.setExpandedSection}
          viewModel={safeToSpendViewModel}
        />

        <SafeToSpendLegendModal
          visible={!!uiState.selectedLegendItem}
          onClose={() => uiState.setSelectedLegendItem(null)}
          type={uiState.selectedLegendItem}
          viewModel={safeToSpendViewModel}
          onRequestExplanation={() => {
            uiState.setSelectedLegendItem(null);
            uiState.setInfoVisible(true);
          }}
        />

        {recentJournalEntries.modals ? (
          <JournalListModals {...recentJournalEntries.modals} />
        ) : null}
      </View>
    </ScreenWithChrome>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  feed: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: Spacing.lg,
    // Nav already separates title from content; keep a small breath only.
    paddingTop: Spacing.xs,
    paddingBottom: Layout.listBottomInset.tab,
  },
});
