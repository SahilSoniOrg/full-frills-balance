import {
  AppButton,
  AppCard,
  AppText,
  Badge,
  EmptyStateView,
  ErrorStateView,
  Icon,
  LoadingView,
} from '@/src/components/core';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { SYNC_CONFLICTS_STRINGS as strings } from '@/src/constants/copy/domains/syncConflictsStrings';
import { Spacing } from '@/src/constants/design-tokens';
import { Box, Stack } from '@/src/design-system';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import {
  useSyncConflictsViewModel,
  type SyncConflictsViewModel,
} from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import type {
  PresentedInvalidatedAction,
  PresentedSyncConflict,
} from '@/src/features/settings/utils/syncConflictPresentation';
import { StyleSheet } from 'react-native';

interface SyncConflictCardProps {
  conflict: PresentedSyncConflict;
  isBusy: boolean;
  busyAction: SyncConflictsViewModel['busyAction'];
  anyActionBusy: boolean;
  isReconflicted: boolean;
  onKeepCloud: (conflictId: string) => void;
  onKeepMine: (conflictId: string) => void;
}

function SyncConflictCard({
  conflict,
  isBusy,
  busyAction,
  anyActionBusy,
  isReconflicted,
  onKeepCloud,
  onKeepMine,
}: SyncConflictCardProps) {
  return (
    <AppCard
      elevation="none"
      radius="lg"
      borderColor="borderSubtle"
      testID={`sync-conflict-card-${conflict.conflictId}`}
      accessible={false}
    >
      <Stack gap="md">
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="sm">
          <Box flexDirection="row" alignItems="center" gap="xs" flexWrap="wrap" flex={1}>
            <Badge variant="default" size="sm">
              {conflict.entityLabel}
            </Badge>
            <Badge
              variant={conflict.isCloudDeleted ? 'error' : 'warning'}
              size="sm"
              testID={`sync-conflict-reason-${conflict.conflictId}`}
            >
              {conflict.reasonBadge}
            </Badge>
            {conflict.isCloudDeleted && conflict.conflictReason !== 'accepted_deletion' && (
              <Badge
                variant="error"
                size="sm"
                testID={`sync-conflict-deleted-badge-${conflict.conflictId}`}
              >
                {strings.cloudDeletedBadge}
              </Badge>
            )}
          </Box>
          <AppText variant="caption" color="secondary">
            {strings.revisionLabel(conflict.acceptedRevision)}
          </AppText>
        </Box>

        <Stack gap="xs">
          <AppText
            variant="subheading"
            accessibilityRole="header"
            testID={`sync-conflict-title-${conflict.conflictId}`}
          >
            {conflict.recordTitle}
          </AppText>
          <AppText variant="bodySmall" color="secondary">
            {conflict.reasonDetail}
          </AppText>
          <AppText variant="caption" color="secondary">
            {conflict.proposedActionLabel} ·{' '}
            {strings.baseRevisionLabel(conflict.proposedBaseRevision)}
          </AppText>
        </Stack>

        {isReconflicted && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Alert}
            title={strings.reconflictedBannerTitle}
            message={strings.reconflictedBannerMessage}
            testID={`sync-conflict-reconflicted-${conflict.conflictId}`}
          />
        )}

        {conflict.isCloudDeleted && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Delete}
            title={strings.cloudDeletedBadge}
            message={
              conflict.supportsDeletionReinstatement
                ? strings.cloudDeletedNote
                : strings.cloudDeletedNoReinstateNote
            }
            testID={`sync-conflict-cloud-deleted-notice-${conflict.conflictId}`}
          />
        )}

        <Box
          background="surfaceSecondary"
          borderRadius="md"
          borderColor="borderSubtle"
          borderWidth={StyleSheet.hairlineWidth}
          padding="md"
          testID={`sync-conflict-comparison-${conflict.conflictId}`}
        >
          <Stack gap="sm">
            <Box flexDirection="row" gap="md">
              <Box flex={1}>
                <AppText variant="caption" weight="semibold" color="secondary">
                  {strings.cloudColumnLabel}
                </AppText>
              </Box>
              <Box flex={1}>
                <AppText variant="caption" weight="semibold" color="secondary">
                  {strings.localColumnLabel}
                </AppText>
              </Box>
            </Box>

            {conflict.comparisons.map((row, index) => (
              <Box
                key={row.key}
                paddingTop={index === 0 ? 'xs' : 'sm'}
                borderColor="borderSubtle"
                style={index > 0 ? styles.comparisonDivider : undefined}
              >
                <Stack gap="xs">
                  <AppText variant="caption" color="secondary">
                    {row.label}
                  </AppText>
                  <Box flexDirection="row" gap="md">
                    <Box flex={1}>
                      <AppText
                        variant="bodySmall"
                        weight={row.changed ? 'semibold' : 'regular'}
                        color={
                          conflict.isCloudDeleted && row.cloudValue.includes('Deleted')
                            ? 'error'
                            : undefined
                        }
                      >
                        {row.cloudValue}
                      </AppText>
                    </Box>
                    <Box flex={1}>
                      <AppText variant="bodySmall" weight={row.changed ? 'semibold' : 'regular'}>
                        {row.localValue}
                      </AppText>
                    </Box>
                  </Box>
                </Stack>
              </Box>
            ))}
          </Stack>
        </Box>

        <Box flexDirection="row" gap="sm">
          <AppButton
            variant="secondary"
            size="sm"
            style={styles.actionButton}
            disabled={anyActionBusy}
            loading={isBusy && busyAction === 'keep_cloud'}
            onPress={() => onKeepCloud(conflict.conflictId)}
            accessibilityLabel={`${strings.keepCloud} for ${conflict.recordTitle}`}
            testID={`sync-conflict-keep-cloud-${conflict.conflictId}`}
          >
            {strings.keepCloud}
          </AppButton>
          <AppButton
            variant="primary"
            size="sm"
            style={styles.actionButton}
            disabled={anyActionBusy}
            loading={isBusy && busyAction === 'keep_mine'}
            onPress={() => onKeepMine(conflict.conflictId)}
            accessibilityLabel={`${strings.keepMine} for ${conflict.recordTitle}`}
            testID={`sync-conflict-keep-mine-${conflict.conflictId}`}
          >
            {strings.keepMine}
          </AppButton>
        </Box>
      </Stack>
    </AppCard>
  );
}

function InvalidatedActionsCard({
  items,
  onDismiss,
}: {
  items: readonly PresentedInvalidatedAction[];
  onDismiss: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <AppCard
      elevation="none"
      radius="lg"
      borderColor="warning"
      testID="sync-conflicts-invalidated-actions"
      accessibilityRole="alert"
    >
      <Stack gap="sm">
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="sm">
          <AppText variant="subheading" color="warning">
            {strings.invalidatedHeading}
          </AppText>
          <Badge variant="warning" size="sm">
            {items.length}
          </Badge>
        </Box>
        <AppText variant="bodySmall" color="secondary">
          {strings.invalidatedSubheading}
        </AppText>
        <Stack gap="xs">
          {items.map(item => (
            <Box
              key={item.actionId}
              background="surfaceSecondary"
              borderRadius="md"
              padding="sm"
              testID={`sync-conflict-invalidated-${item.actionId}`}
            >
              <AppText variant="bodySmall">{item.explanation}</AppText>
            </Box>
          ))}
        </Stack>
        <Box alignItems="flex-start">
          <AppButton variant="ghost" size="sm" onPress={onDismiss}>
            {strings.invalidatedDismiss}
          </AppButton>
        </Box>
      </Stack>
    </AppCard>
  );
}

export function SyncConflictsView({ vm }: { vm: SyncConflictsViewModel }) {
  const anyActionBusy = vm.busyConflictId !== null || vm.bulkBusy;
  const showEmpty = !vm.loading && !vm.error && vm.isWorkplaceSynced && vm.conflicts.length === 0;
  const showNotSynced =
    !vm.loading && !vm.error && !vm.isWorkplaceSynced && vm.conflicts.length === 0;

  return (
    <SettingsLayout title={strings.screenTitle}>
      <Stack gap="md">
        {vm.isWorkplaceSynced && (
          <AppText
            variant="caption"
            color="secondary"
            accessibilityLiveRegion="polite"
            testID="sync-conflicts-scope-summary"
          >
            {strings.scopeSummary(vm.workplaceName, vm.openConflictCount)}
          </AppText>
        )}

        <LoadingView loading={vm.loading} variant="inline" />

        {vm.error && (
          <ErrorStateView
            variant="inline"
            message={vm.error}
            onRetry={vm.retry}
            retryLabel={strings.retry}
          />
        )}

        {vm.notice && (
          <NoticeBanner
            tone={vm.notice.tone}
            message={vm.notice.message}
            testID="sync-conflicts-notice"
          />
        )}

        <InvalidatedActionsCard
          items={vm.invalidatedActions}
          onDismiss={vm.onDismissInvalidatedActions}
        />

        {showNotSynced ? (
          <EmptyStateView
            icon={Icon.Alert}
            title={strings.notSyncedTitle}
            subtitle={strings.notSyncedSubtitle(vm.workplaceName)}
            primaryActionLabel={strings.openCloudAccount}
            onPrimaryAction={vm.onOpenCloudAccount}
          />
        ) : showEmpty ? (
          <EmptyStateView
            icon={Icon.CheckCircle}
            title={strings.emptyTitle}
            subtitle={strings.emptySubtitle(vm.workplaceName)}
          />
        ) : (
          <>
            {vm.conflicts.map(conflict => (
              <SyncConflictCard
                key={conflict.conflictId}
                conflict={conflict}
                isBusy={vm.busyConflictId === conflict.conflictId}
                busyAction={vm.busyAction}
                anyActionBusy={anyActionBusy}
                isReconflicted={vm.reconflictedConflictId === conflict.conflictId}
                onKeepCloud={vm.onKeepCloud}
                onKeepMine={vm.onKeepMine}
              />
            ))}

            {vm.conflicts.length > 0 && (
              <AppCard
                elevation="none"
                radius="lg"
                borderColor="borderSubtle"
                testID="sync-conflicts-bulk-card"
              >
                <Stack gap="sm">
                  <AppText variant="subheading">{strings.discardSectionTitle}</AppText>
                  <AppText variant="bodySmall" color="secondary">
                    {strings.discardDescription}
                  </AppText>
                  <AppButton
                    variant="destructive-outline"
                    size="md"
                    disabled={anyActionBusy}
                    loading={vm.bulkBusy}
                    onPress={vm.onDiscardMyConflicts}
                    accessibilityLabel={`${strings.discardButton} for ${vm.workplaceName}`}
                    testID="sync-conflicts-discard-all"
                  >
                    {strings.discardButton}
                  </AppButton>
                </Stack>
              </AppCard>
            )}
          </>
        )}
      </Stack>
    </SettingsLayout>
  );
}

export default function SyncConflictsScreen() {
  const vm = useSyncConflictsViewModel();
  return <SyncConflictsView vm={vm} />;
}

const styles = StyleSheet.create({
  actionButton: {
    flex: 1,
  },
  comparisonDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: Spacing.xs,
  },
});
