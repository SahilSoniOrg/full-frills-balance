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
import { useState } from 'react';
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
      {fields.map((field, index) => (
        <View
          key={`${field.label}-${index}`}
          style={[
            styles.diffRow,
            index > 0 && {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: theme.borderSubtle,
            },
          ]}
        >
          <AppText variant="caption" color="secondary">
            {field.label}
          </AppText>
          <AppText variant="bodySmall">
            {strings.cloudVersionLabel}: {field.cloudValue}
          </AppText>
          <AppText variant="bodySmall">
            {strings.localVersionLabel}: {field.localValue}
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
  notice: SyncConflictsViewModel['notice'];
}

function SyncConflictCard({
  conflict,
  isBusy,
  busyAction,
  anyActionBusy,
  onKeepCloud,
  onKeepMine,
  notice,
}: SyncConflictCardProps) {
  const recovery = conflict.recovery;
  const creation = recovery && conflict.acceptedRevision === 0 && !conflict.isLocalDeleted;
  const transaction = creation && conflict.entityType === 'journal';
  const group = recovery && (conflict.groupSize ?? 1) > 1;
  const cloudLabel = !recovery
    ? strings.keepCloud
    : group
      ? strings.discardGroup
      : transaction
        ? strings.discardTransaction
        : creation
          ? strings.discardLocal
          : strings.keepCloudVersion;
  const localLabel = !recovery
    ? strings.keepMine
    : conflict.applyTogether
      ? strings.applyTogether
      : transaction
        ? strings.addTransaction
        : strings.applyLocal;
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
        {!recovery && (
          <AppText variant="caption" color="secondary">
            {strings.revisionLabel(conflict.acceptedRevision)} ·{' '}
            {strings.baseRevisionLabel(conflict.proposedBaseRevision)} ·{' '}
            {conflict.proposedActionLabel}
          </AppText>
        )}
        <AppText variant="bodySmall">
          {!recovery
            ? strings.affectedWritesNote
            : group
              ? conflict.applyTogether
                ? strings.activityGroupNote
                : strings.groupNote
              : creation
                ? strings.creationNote
                : strings.recoveryNote}
        </AppText>
        {(!recovery || group) && (
          <>
            <AppText variant="subheading" accessibilityRole="header">
              {strings.affectedWrites}
            </AppText>
            {conflict.scopeDetails.map((detail, index) => (
              <AppText key={index} variant="bodySmall" selectable>
                {detail}
              </AppText>
            ))}
          </>
        )}
        {!conflict.reviewable && (
          <NoticeBanner tone="warning" message={strings.reviewUnavailable} />
        )}

        {conflict.isCloudDeleted && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Delete}
            title={strings.cloudDeletedBadge}
            message={strings.cloudDeletedNote}
            testID={`sync-conflict-cloud-deleted-notice-${conflict.conflictId}`}
          />
        )}

        {conflict.conflictReason === 'planned_occurrence_diverged' && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Alert}
            title={strings.keepMineUnavailable}
            message={strings.keepMineUnavailableNote}
            testID={`sync-conflict-keep-mine-unavailable-${conflict.conflictId}`}
          />
        )}

        {notice && <NoticeBanner tone={notice.tone} message={notice.message} />}
        <Box flexDirection={recovery ? 'column' : 'row'} gap="sm">
          <AppButton
            variant="secondary"
            size="sm"
            style={recovery ? undefined : styles.actionButton}
            disabled={anyActionBusy || !conflict.reviewable}
            loading={isBusy && busyAction === 'keep_cloud'}
            onPress={() => onKeepCloud(conflict.conflictId)}
            accessibilityLabel={`${cloudLabel} for ${conflict.recordTitle}`}
            testID={`sync-conflict-keep-cloud-${conflict.conflictId}`}
          >
            {cloudLabel}
          </AppButton>
          <AppButton
            variant="secondary"
            size="sm"
            style={recovery ? undefined : styles.actionButton}
            disabled={anyActionBusy || !conflict.supportsKeepMine}
            loading={isBusy && busyAction === 'keep_mine'}
            onPress={() => onKeepMine(conflict.conflictId)}
            accessibilityLabel={`${localLabel} for ${conflict.recordTitle}`}
            testID={`sync-conflict-keep-mine-${conflict.conflictId}`}
          >
            {localLabel}
          </AppButton>
        </Box>
      </Stack>
    </AppCard>
  );
}

interface FailedActionCardProps {
  action: PresentedFailedAction;
  disabled: boolean;
  onRepair: (actionId: string, index: number) => void;
  notice: SyncConflictsViewModel['notice'];
}

function FailedActionCard({ action, disabled, onRepair, notice }: FailedActionCardProps) {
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

        <AppText variant="caption" color="secondary">
          {strings.failedRecords}
        </AppText>
        {action.records.map((record, index) => (
          <AppText key={index} variant="bodySmall" selectable>
            {record}
          </AppText>
        ))}
        <NoticeBanner
          tone="warning"
          title={action.warningTitle}
          message={action.warningMessage}
          testID={`sync-failed-action-notice-${action.actionId}`}
        />
        {notice && <NoticeBanner tone={notice.tone} message={notice.message} />}
        {action.repairTargets.length > 0 && (
          <AppText variant="bodySmall" color="secondary">
            {strings.repairNote}
          </AppText>
        )}
        {(action.hasUnsupportedRepair || action.repairTargets.length === 0) && (
          <AppText variant="bodySmall" color="secondary">
            {strings.repairUnavailable}
          </AppText>
        )}
        {action.repairTargets.map((target, index) => (
          <AppButton
            key={`${target.entityType}-${target.entityId}`}
            variant="secondary"
            size="sm"
            disabled={disabled}
            onPress={() => onRepair(action.actionId, index)}
          >
            {strings.repairFailedAction(target.label)}
          </AppButton>
        ))}
      </Stack>
    </AppCard>
  );
}

export function SyncConflictsView({ vm }: { vm: SyncConflictsViewModel }) {
  const anyActionBusy = vm.busyAction !== null;
  const recoveryCount = vm.conflicts.filter(item => item.recovery).length;
  const recovery = !!recoveryCount || !!vm.recoveryState;
  const [page, setPage] = useState(0);
  const pageSize = 5;
  const issues = [
    ...vm.failedActions.map(action => ({ kind: 'failed' as const, action })),
    ...vm.conflicts.map(conflict => ({ kind: 'conflict' as const, conflict })),
  ];
  const pageCount = Math.max(1, Math.ceil(issues.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleIssues = issues.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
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
    <SettingsLayout title={recovery ? strings.recoveryTitle : strings.screenTitle}>
      <Stack gap="md">
        {!!recoveryCount && (
          <NoticeBanner
            tone="info"
            title={strings.reconnectTitle}
            message={strings.recoveryBody(recoveryCount)}
            testID="review-local-changes"
          />
        )}
        {vm.isWorkplaceSynced && (!recovery || !!recoveryCount) && (
          <AppText
            variant="caption"
            color="secondary"
            accessibilityLiveRegion="polite"
            testID="sync-conflicts-scope-summary"
          >
            {recovery && vm.totalIssueCount === recoveryCount
              ? vm.workplaceName
              : strings.scopeSummary(vm.workplaceName, vm.totalIssueCount)}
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

        {vm.notice &&
          (!recovery || vm.notice.tone !== 'info' || !showEmpty) &&
          (!vm.notice.actionId ||
            !visibleIssues.some(issue =>
              issue.kind === 'failed'
                ? issue.action.actionId === vm.notice?.actionId
                : issue.conflict.conflictId === vm.notice?.actionId,
            )) && (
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
            title={
              !recovery
                ? strings.emptyTitle
                : vm.recoveryState === 'complete'
                  ? strings.reviewedTitle
                  : strings.reviewPendingTitle
            }
            subtitle={
              !recovery
                ? strings.emptySubtitle(vm.workplaceName)
                : vm.recoveryState === 'complete'
                  ? strings.reviewedBody(vm.workplaceName)
                  : vm.recoveryState === 'paused'
                    ? strings.reviewPausedBody
                    : strings.reviewPendingBody
            }
          />
        ) : (
          visibleIssues.map(issue =>
            issue.kind === 'failed' ? (
              <FailedActionCard
                key={issue.action.actionId}
                action={issue.action}
                disabled={anyActionBusy}
                onRepair={vm.onRepairFailedAction}
                notice={vm.notice?.actionId === issue.action.actionId ? vm.notice : null}
              />
            ) : (
              <SyncConflictCard
                key={issue.conflict.conflictId}
                conflict={issue.conflict}
                isBusy={vm.busyConflictId === issue.conflict.conflictId}
                busyAction={vm.busyAction}
                anyActionBusy={anyActionBusy}
                onKeepCloud={vm.onKeepCloud}
                onKeepMine={vm.onKeepMine}
                notice={vm.notice?.actionId === issue.conflict.conflictId ? vm.notice : null}
              />
            ),
          )
        )}
        {pageCount > 1 && (
          <Box flexDirection="row" alignItems="center" gap="sm">
            <AppButton
              variant="secondary"
              size="sm"
              disabled={currentPage === 0}
              onPress={() => setPage(currentPage - 1)}
            >
              {strings.previousPage}
            </AppButton>
            <AppText variant="caption">{strings.pageLabel(currentPage + 1, pageCount)}</AppText>
            <AppButton
              variant="secondary"
              size="sm"
              disabled={currentPage === pageCount - 1}
              onPress={() => setPage(currentPage + 1)}
            >
              {strings.nextPage}
            </AppButton>
          </Box>
        )}
        {showDiscardAll && pageCount === 1 && (
          <Stack gap="sm">
            <AppText variant="caption" color="secondary">
              {strings.reviewBeforeDiscard}
            </AppText>
            <AppButton
              variant="destructive-outline"
              size="sm"
              disabled={anyActionBusy || vm.conflicts.some(conflict => !conflict.reviewable)}
              loading={vm.busyAction === 'discard_all'}
              onPress={vm.onDiscardMyConflicts}
              testID="sync-conflicts-discard-all"
            >
              {recoveryCount === vm.conflicts.length
                ? strings.discardRemaining
                : strings.discardMyConflicts}
            </AppButton>
          </Stack>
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
  diffRow: {
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.sm,
    gap: Spacing.sm,
    alignItems: 'flex-start',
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
