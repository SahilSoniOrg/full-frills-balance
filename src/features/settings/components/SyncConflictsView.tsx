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
import { Shape, Spacing } from '@/src/constants';
import { Box, Stack } from '@/src/design-system';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import {
  useSyncConflictsViewModel,
  type SyncConflictsViewModel,
} from '@/src/features/settings/hooks/useSyncConflictsViewModel';
import type {
  ConflictFieldDiff,
  PresentedFailedAction,
  PresentedSyncConflict,
} from '@/src/features/settings/utils/syncConflictPresentation';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useTheme } from '@/src/hooks/use-theme';
import { StyleSheet, View } from 'react-native';

function ConflictDiffTable({ fields }: { fields: readonly ConflictFieldDiff[] }) {
  const { theme } = useTheme();

  if (fields.length === 0) {
    return (
      <AppText variant="caption" color="secondary">
        {strings.noFieldDiffsNote}
      </AppText>
    );
  }

  return (
    <View
      style={[
        styles.diffContainer,
        {
          backgroundColor: theme.surfaceSecondary,
          borderColor: theme.borderSubtle,
        },
      ]}
    >
      <View style={[styles.diffHeaderRow, { borderBottomColor: theme.borderSubtle }]}>
        <View style={styles.diffLabelCol} />
        <AppText variant="caption" color="secondary" style={styles.diffValueCol}>
          {strings.cloudVersionLabel}
        </AppText>
        <AppText variant="caption" color="secondary" style={styles.diffValueCol}>
          {strings.localVersionLabel}
        </AppText>
      </View>
      {fields.map((field, index) => (
        <View
          key={`${field.label}-${index}`}
          style={[
            styles.diffRow,
            index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.borderSubtle },
          ]}
        >
          <AppText variant="caption" color="secondary" style={styles.diffLabelCol}>
            {field.label}
          </AppText>
          <AppText variant="bodySmall" style={styles.diffValueCol}>
            {field.cloudValue}
          </AppText>
          <AppText variant="bodySmall" style={styles.diffValueCol}>
            {field.localValue}
          </AppText>
        </View>
      ))}
    </View>
  );
}

interface SyncConflictCardProps {
  conflict: PresentedSyncConflict;
  isBusy: boolean;
  busyAction: SyncConflictsViewModel['busyAction'];
  anyActionBusy: boolean;
  onKeepCloud: (conflictId: string) => void;
  onKeepMine: (conflictId: string) => void;
}

function SyncConflictCard({
  conflict,
  isBusy,
  busyAction,
  anyActionBusy,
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
        <Box flexDirection="row" alignItems="center" gap="xs" flexWrap="wrap">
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
        </Stack>

        <ConflictDiffTable fields={conflict.fields} />

        {conflict.isCloudDeleted && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Delete}
            title={strings.cloudDeletedBadge}
            message={strings.cloudDeletedNote}
            testID={`sync-conflict-cloud-deleted-notice-${conflict.conflictId}`}
          />
        )}

        {!conflict.supportsKeepMine && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Alert}
            title={strings.keepMineUnavailable}
            message={strings.keepMineUnavailableNote}
            testID={`sync-conflict-keep-mine-unavailable-${conflict.conflictId}`}
          />
        )}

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
            disabled={anyActionBusy || !conflict.supportsKeepMine}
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

interface FailedActionCardProps {
  action: PresentedFailedAction;
  isBusy: boolean;
  busyAction: SyncConflictsViewModel['busyAction'];
  anyActionBusy: boolean;
  onDiscardFailed: (actionId: string) => void;
}

function FailedActionCard({
  action,
  isBusy,
  busyAction,
  anyActionBusy,
  onDiscardFailed,
}: FailedActionCardProps) {
  return (
    <AppCard
      elevation="none"
      radius="lg"
      borderColor="borderSubtle"
      testID={`sync-failed-action-${action.actionId}`}
    >
      <Stack gap="sm">
        <Box flexDirection="row" alignItems="center" gap="xs" flexWrap="wrap">
          <Badge variant="default" size="sm">
            {action.entityLabel}
          </Badge>
          {action.extraRecordCount > 0 && (
            <Badge variant="default" size="sm">
              {strings.failedActionMoreRecords(action.extraRecordCount)}
            </Badge>
          )}
        </Box>

        <AppText variant="subheading" accessibilityRole="header">
          {action.recordTitle}
        </AppText>

        <NoticeBanner
          tone="warning"
          title={action.warningTitle}
          message={action.warningMessage}
          testID={`sync-failed-action-notice-${action.actionId}`}
        />

        <AppButton
          variant="outline"
          size="sm"
          disabled={anyActionBusy}
          loading={isBusy && busyAction === 'discard_failed'}
          onPress={() => onDiscardFailed(action.actionId)}
          testID={`sync-failed-action-discard-${action.actionId}`}
        >
          {strings.discardFailedAction}
        </AppButton>
      </Stack>
    </AppCard>
  );
}

export function SyncConflictsView({ vm }: { vm: SyncConflictsViewModel }) {
  const anyActionBusy = vm.busyAction !== null;
  const showEmpty =
    !vm.loading &&
    !vm.error &&
    vm.isWorkplaceSynced &&
    vm.conflicts.length === 0 &&
    vm.failedActions.length === 0;
  const showNotSynced =
    !vm.loading &&
    !vm.error &&
    !vm.isWorkplaceSynced &&
    vm.conflicts.length === 0 &&
    vm.failedActions.length === 0;
  const showDiscardAll = !vm.loading && !vm.error && vm.conflicts.length > 0;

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
            {strings.scopeSummary(vm.workplaceName, vm.totalIssueCount)}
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

        {vm.blockedEditCount > 0 && (
          <NoticeBanner
            tone="info"
            icon={Icon.Info}
            message={strings.blockedEditsNotice(vm.blockedEditCount)}
            testID="sync-conflicts-blocked-notice"
          />
        )}

        {showDiscardAll && (
          <Box flexDirection="row" justifyContent="flex-end">
            <AppButton
              variant="destructive-outline"
              size="sm"
              disabled={anyActionBusy}
              loading={vm.busyAction === 'discard_all'}
              onPress={vm.onDiscardMyConflicts}
              testID="sync-conflicts-discard-all"
            >
              {strings.discardMyConflicts}
            </AppButton>
          </Box>
        )}

        {vm.failedActions.length > 0 && (
          <Stack gap="sm">
            <AppText variant="subheading" accessibilityRole="header">
              {strings.failedActionsTitle}
            </AppText>
            {vm.failedActions.map(action => (
              <FailedActionCard
                key={action.actionId}
                action={action}
                isBusy={vm.busyConflictId === action.actionId}
                busyAction={vm.busyAction}
                anyActionBusy={anyActionBusy}
                onDiscardFailed={vm.onDiscardFailedAction}
              />
            ))}
          </Stack>
        )}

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
          vm.conflicts.map(conflict => (
            <SyncConflictCard
              key={conflict.conflictId}
              conflict={conflict}
              isBusy={vm.busyConflictId === conflict.conflictId}
              busyAction={vm.busyAction}
              anyActionBusy={anyActionBusy}
              onKeepCloud={vm.onKeepCloud}
              onKeepMine={vm.onKeepMine}
            />
          ))
        )}
      </Stack>
    </SettingsLayout>
  );
}

const styles = StyleSheet.create({
  actionButton: {
    flex: 1,
  },
  diffContainer: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Shape.radius.md,
    overflow: 'hidden',
  },
  diffHeaderRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: Spacing.sm,
  },
  diffRow: {
    flexDirection: 'row',
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
    alignItems: 'flex-start',
  },
  diffLabelCol: {
    width: '28%',
  },
  diffValueCol: {
    flex: 1,
  },
});

function SyncConflictsRoute() {
  const vm = useSyncConflictsViewModel();
  return <SyncConflictsView vm={vm} />;
}

export default function SyncConflictsScreen() {
  const { workplaceId } = useWorkplace();
  return <SyncConflictsRoute key={workplaceId} />;
}
