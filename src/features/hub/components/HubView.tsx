import {
  Icon,
  AppButton,
  AppCard,
  AppText,
  AppIcon,
  AppTabs,
  EmptyStateView,
  ErrorStateView,
  ListGroup,
  ListRow,
  LoadingView,
} from '@/src/components/core';
import { SectionLabel } from '@/src/components/shared/SectionLabel';
import { REVIEW_WORK_STRINGS as reviewCopy } from '@/src/constants/copy/domains/reviewWorkStrings';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { ScreenWithChrome } from '@/src/components/layout';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { AppConfig, Shape, Size, Spacing } from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';
import { DeferredSetupSuggestions } from '@/src/features/hub/components/DeferredSetupSuggestions';
import { CatchUp } from '@/src/features/hub/components/CatchUp';
import { HubWidget } from '@/src/features/hub/components/HubWidget';
import { insightTypePresentation } from '@/src/features/hub/helpers/insightTypePresentation';
import type { HubViewModel } from '@/src/features/hub/hooks/useHubViewModel';
import { useTheme } from '@/src/hooks/use-theme';
import type { Insight } from '@/src/services/insight/insightTypes';
import { StyleSheet } from 'react-native';

function HubActiveContent({
  activeInsights,
  isInsightsLoading,
  insightsError,
  retryInsights,
  hasOtherContent,
  currencyCode,
  emptyStateTitle,
  dismissInsight,
  onOpenInsight,
  onCreateEmergencyAccount,
}: {
  activeInsights: Insight[];
  isInsightsLoading: boolean;
  insightsError?: Error | null;
  retryInsights?: () => void;
  hasOtherContent: boolean;
  currencyCode: string;
  emptyStateTitle: string;
  dismissInsight: (id: string) => void;
  onOpenInsight: (insight: Insight) => void;
  onCreateEmergencyAccount: () => void;
}) {
  if (activeInsights.length > 0) {
    return (
      <HubWidget
        insights={activeInsights}
        currencyCode={currencyCode}
        onDismiss={dismissInsight}
        onOpenInsight={onOpenInsight}
        onCreateEmergencyAccount={onCreateEmergencyAccount}
        hideManageDismissed
      />
    );
  }
  if (isInsightsLoading) {
    return <LoadingView loading variant="inline" text={AppConfig.strings.common.loading} />;
  }
  if (insightsError) {
    return (
      <ErrorStateView variant="inline" message={insightsError.message} onRetry={retryInsights} />
    );
  }
  if (!hasOtherContent) {
    return <EmptyStateView icon={Icon.Info} title={emptyStateTitle} style={styles.emptyState} />;
  }
  return null;
}

function HubDismissedContent({
  dismissedInsights,
  isInsightsLoading,
  insightsError,
  retryInsights,
  noDismissedTitle,
  restoreLabel,
  restoreInsight,
}: {
  dismissedInsights: Insight[];
  isInsightsLoading: boolean;
  insightsError?: Error | null;
  retryInsights?: () => void;
  noDismissedTitle: string;
  restoreLabel: string;
  restoreInsight: (id: string) => void;
}) {
  const { theme } = useTheme();

  if (dismissedInsights.length > 0) {
    return (
      <ListGroup
        items={dismissedInsights}
        toRow={(item: Insight) => ({
          id: item.id,
          leading: (
            <AppIcon
              name={insightTypePresentation(item.type).icon}
              size={Size.xs}
              color={theme.text}
            />
          ),
          title: item.message,
          subtitle: item.description,
          trailing: (
            <AppButton
              size="sm"
              onPress={() => restoreInsight(item.id)}
              style={styles.restoreButton}
            >
              {restoreLabel}
            </AppButton>
          ),
        })}
      />
    );
  }
  if (isInsightsLoading) {
    return <LoadingView loading variant="inline" text={AppConfig.strings.common.loading} />;
  }
  if (insightsError) {
    return (
      <ErrorStateView variant="inline" message={insightsError.message} onRetry={retryInsights} />
    );
  }
  return <EmptyStateView icon={Icon.Info} title={noDismissedTitle} style={styles.emptyState} />;
}

export function HubView({
  activeTab,
  setActiveTab,
  tabOptions,
  activeInsights,
  dismissedInsights,
  isInsightsLoading,
  insightsError,
  retryInsights,
  unreadSmsCount,
  requiredWork,
  currencyCode,
  strings,
  dismissInsight,
  restoreInsight,
  onOpenInbox,
  onOpenInsight,
  onCreateEmergencyAccount,
  chrome,
  startCatchUp,
}: HubViewModel & { chrome: ScreenNavChrome; startCatchUp?: boolean }) {
  const { theme } = useTheme();
  const update = activeInsights.find(item => item.type === 'app-update');
  const remainingInsights = update
    ? activeInsights.filter(item => item !== update)
    : activeInsights;
  const updateAction = update?.updateReady
    ? AppConfig.strings.update.restart
    : AppConfig.strings.update.updateNow;

  return (
    <ScreenWithChrome chrome={chrome} withPadding={false} scrollable>
      <Box marginTop="md">
        <AppTabs options={tabOptions} value={activeTab} onChange={setActiveTab} />
      </Box>

      <Box padding="lg" flex={1}>
        {activeTab === 'active' && update ? (
          <AppCard padding="lg" marginBottom="lg" elevation="none" borderColor="primaryLight">
            <Stack gap="md">
              <Inline align="center" gap="md">
                <Box style={[styles.updateIcon, { backgroundColor: theme.primaryLight }]}>
                  <AppIcon
                    name={update.updateReady ? Icon.Refresh : Icon.Save}
                    size={Size.iconMd}
                    color={theme.onPrimaryLight}
                  />
                </Box>
                <Stack gap="xs" flex={1}>
                  <AppText variant="subheading" weight="semibold">
                    {update.message}
                  </AppText>
                  <AppText variant="caption" color="secondary">
                    {update.description}
                  </AppText>
                </Stack>
              </Inline>
              <Inline gap="sm" align="center" flexWrap="wrap">
                <AppButton accessibilityLabel={updateAction} onPress={() => onOpenInsight(update)}>
                  {updateAction}
                </AppButton>
                <AppButton
                  variant="ghost"
                  accessibilityLabel="Dismiss update"
                  onPress={() => dismissInsight(update.id)}
                >
                  {strings.dismiss}
                </AppButton>
              </Inline>
            </Stack>
          </AppCard>
        ) : null}
        {activeTab === 'active' && requiredWork ? (
          <Box marginBottom="md">
            <CatchUp work={requiredWork} startOpen={startCatchUp} />
          </Box>
        ) : null}
        {activeTab === 'active' && requiredWork ? (
          <>
            {requiredWork.error ? (
              <ErrorStateView
                variant="inline"
                message={reviewCopy.loadError}
                onRetry={requiredWork.retry}
              />
            ) : requiredWork.loading ? (
              <LoadingView loading variant="inline" text={AppConfig.strings.common.loading} />
            ) : null}
            {requiredWork.syncIssues > 0 || requiredWork.overdueAccounts > 0 ? (
              <Box marginBottom="md">
                <SectionLabel label={reviewCopy.needsAttention} marginTop="none" />
                <ListGroup>
                  {requiredWork.syncIssues > 0 ? (
                    <ListRow
                      title={reviewCopy.syncIssues}
                      icon={Icon.Alert}
                      onPress={AppNavigation.toSyncConflicts}
                    />
                  ) : null}
                  {requiredWork.overdueAccounts > 0 ? (
                    <ListRow
                      title={reviewCopy.overdueAccounts}
                      icon={Icon.Calendar}
                      onPress={AppNavigation.toAccounts}
                    />
                  ) : null}
                </ListGroup>
              </Box>
            ) : null}
            {requiredWork.pendingImports > 0 || requiredWork.categorization > 0 ? (
              <Box marginBottom="md">
                <SectionLabel label={reviewCopy.toReview} marginTop="none" />
                <ListGroup>
                  {requiredWork.pendingImports > 0 ? (
                    <ListRow
                      title={reviewCopy.pendingImports}
                      icon={Icon.Inbox}
                      onPress={onOpenInbox}
                    />
                  ) : null}
                  {requiredWork.categorization > 0 ? (
                    <ListRow
                      title={reviewCopy.categorization}
                      icon={Icon.Tag}
                      onPress={AppNavigation.toCategorizationReview}
                    />
                  ) : null}
                </ListGroup>
              </Box>
            ) : null}
          </>
        ) : null}

        {activeTab === 'active' ? (
          <HubActiveContent
            activeInsights={remainingInsights}
            isInsightsLoading={isInsightsLoading}
            insightsError={insightsError}
            retryInsights={retryInsights}
            hasOtherContent={Boolean(
              update ||
              (requiredWork
                ? requiredWork.taskCount || requiredWork.loading || requiredWork.error
                : unreadSmsCount),
            )}
            currencyCode={currencyCode}
            emptyStateTitle={strings.emptyState}
            dismissInsight={dismissInsight}
            onOpenInsight={onOpenInsight}
            onCreateEmergencyAccount={onCreateEmergencyAccount}
          />
        ) : (
          <HubDismissedContent
            dismissedInsights={dismissedInsights}
            isInsightsLoading={isInsightsLoading}
            insightsError={insightsError}
            retryInsights={retryInsights}
            noDismissedTitle={strings.noDismissed}
            restoreLabel={strings.restore}
            restoreInsight={restoreInsight}
          />
        )}
        {activeTab === 'active' ? (
          <Box marginTop="md" marginBottom="md">
            <SectionLabel label={reviewCopy.optional} marginTop="none" />
            <ListGroup>
              <ListRow
                title={reviewCopy.matching}
                icon={Icon.Zap}
                onPress={AppNavigation.toCaptureSuggestions}
              />
            </ListGroup>
          </Box>
        ) : null}
        {activeTab === 'active' ? <DeferredSetupSuggestions /> : null}
      </Box>
    </ScreenWithChrome>
  );
}

const styles = StyleSheet.create({
  updateIcon: {
    width: Size.xl,
    height: Size.xl,
    borderRadius: Shape.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyState: {
    marginTop: Spacing.xxxl,
  },
  restoreButton: {
    borderRadius: Shape.radius.xl,
  },
});
