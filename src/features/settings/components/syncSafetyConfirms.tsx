import { AppButton, AppText } from '@/src/components/core';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import { confirm } from '@/src/services/feedback/alerts';
import type { SignOutWorkSummary, WorkplaceRemovalImpact } from '@/src/services/sync';

export function showPublishDisclosureConfirm(args: {
  workplaceName: string;
  onOpenPrivacyPolicy: () => void;
  onConfirm: () => void;
}): void {
  confirm.show({
    title: strings.disclosureTitle,
    message: `${args.workplaceName}\n${strings.disclosureBody}`,
    confirmText: strings.confirmPublish,
    cancelText: strings.cancel,
    onConfirm: args.onConfirm,
    messageContent: (
      <Stack gap="sm">
        <AppText>{args.workplaceName}</AppText>
        <AppText variant="bodySmall">{strings.disclosureBody}</AppText>
        <AppButton variant="ghost" onPress={args.onOpenPrivacyPolicy}>
          {strings.privacyPolicyLink}
        </AppButton>
      </Stack>
    ),
  });
}

export function showSignOutResetConfirm(args: {
  summary: SignOutWorkSummary;
  warning: string | null;
  onExport: () => void;
  onSyncBefore: () => void;
  onConfirm: () => void;
}): void {
  const { summary, warning } = args;
  confirm.show({
    title: strings.signOutReviewTitle,
    message: [
      strings.signOutReviewBody,
      strings.signOutLocalOnlyCount(summary.localOnlyWorkplaceCount),
      strings.signOutPendingEditsCount(summary.pendingEditCount),
      strings.signOutPendingPublishesCount(summary.pendingPublishCount),
      strings.signOutConflictsCount(summary.conflictCount),
      strings.signOutFailedUploadsCount(summary.failedUploadCount),
      warning ?? '',
    ]
      .filter(Boolean)
      .join('\n'),
    confirmText: strings.signOutConfirmReset,
    cancelText: strings.cancel,
    destructive: true,
    onConfirm: args.onConfirm,
    messageContent: (
      <Stack gap="sm" testID="cloud-sign-out-review">
        <AppText variant="bodySmall">{strings.signOutReviewBody}</AppText>
        {summary.localOnlyWorkplaceCount > 0 && (
          <NoticeBanner tone="warning" message={strings.signOutLocalOnlyWarning} />
        )}
        <AppText variant="bodySmall" testID="sign-out-local-only-count">
          {strings.signOutLocalOnlyCount(summary.localOnlyWorkplaceCount)}
        </AppText>
        <AppText variant="bodySmall" testID="sign-out-pending-edits-count">
          {strings.signOutPendingEditsCount(summary.pendingEditCount)}
        </AppText>
        <AppText variant="bodySmall" testID="sign-out-pending-publishes-count">
          {strings.signOutPendingPublishesCount(summary.pendingPublishCount)}
        </AppText>
        <AppText variant="bodySmall" testID="sign-out-conflicts-count">
          {strings.signOutConflictsCount(summary.conflictCount)}
        </AppText>
        <AppText variant="bodySmall" testID="sign-out-failed-uploads-count">
          {strings.signOutFailedUploadsCount(summary.failedUploadCount)}
        </AppText>
        {warning && <NoticeBanner tone="warning" message={warning} />}
        <AppButton variant="secondary" onPress={args.onExport} testID="sign-out-export-backup">
          {strings.signOutExportBackup}
        </AppButton>
        <AppButton
          variant="secondary"
          disabled={summary.syncedWorkplaceCount === 0}
          onPress={args.onSyncBefore}
          testID="sign-out-sync-before"
        >
          {strings.signOutSyncBefore}
        </AppButton>
      </Stack>
    ),
  });
}

export function showCloudDeletionConfirm(args: {
  workplaceName: string;
  impact: WorkplaceRemovalImpact;
  onConfirm: () => void;
}): void {
  const deadline = new Date(args.impact.estimatedDeletionExpiresAt).toLocaleDateString();
  confirm.show({
    title: strings.cloudDeleteReviewTitle,
    message: strings.cloudDeleteReviewBody(args.workplaceName, deadline),
    confirmText: strings.cloudDeleteConfirmButton,
    cancelText: strings.cancel,
    destructive: true,
    onConfirm: args.onConfirm,
    messageContent: (
      <Stack gap="sm" testID="workplace-cloud-delete-review">
        <AppText variant="bodySmall">
          {strings.cloudDeleteReviewBody(args.workplaceName, deadline)}
        </AppText>
        <AppText variant="bodySmall" testID="cloud-delete-deadline">
          {strings.cloudDeleteDeadlineLabel(deadline)}
        </AppText>
        <AppText variant="bodySmall" testID="cloud-delete-pending-edits">
          {strings.cloudDeletePendingEditsCount(args.impact.pendingEditCount)}
        </AppText>
        <AppText variant="bodySmall" testID="cloud-delete-conflicts">
          {strings.cloudDeleteConflictsCount(args.impact.conflictCount)}
        </AppText>
      </Stack>
    ),
  });
}
