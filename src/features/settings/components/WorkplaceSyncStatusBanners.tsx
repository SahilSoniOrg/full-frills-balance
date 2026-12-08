import { AppButton } from '@/src/components/core';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Inline, Stack } from '@/src/design-system';
import type { SyncPausedReason } from '@/src/services/sync';
import type { ReactNode } from 'react';

interface WorkplaceSyncStatusBannersProps {
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  lastSyncError?: string | null;
  expiredTestID?: string;
  deletionTestID?: string;
  incarnationMismatchTestID?: string;
  deletionAction?: ReactNode;
  incarnationRecoveryActions?: ReactNode;
}

export function WorkplaceSyncStatusBanners({
  syncPausedReason,
  cloudDeletionExpiresAt,
  lastSyncError,
  expiredTestID,
  deletionTestID,
  incarnationMismatchTestID,
  deletionAction,
  incarnationRecoveryActions,
}: WorkplaceSyncStatusBannersProps) {
  const isDeletionPending = syncPausedReason === 'deletion_pending';
  const isCloudExpired = syncPausedReason === 'cloud_expired';
  const isIncarnationMismatch = syncPausedReason === 'incarnation_mismatch';
  const deadline =
    cloudDeletionExpiresAt != null ? new Date(cloudDeletionExpiresAt).toLocaleDateString() : null;
  if (!isDeletionPending && !isCloudExpired && !isIncarnationMismatch && !lastSyncError) return null;

  return (
    <Stack gap="xs">
      {isCloudExpired && (
        <NoticeBanner tone="warning" message={strings.cloudExpiredBanner} testID={expiredTestID} />
      )}
      {isDeletionPending && (
        <NoticeBanner
          tone="warning"
          message={
            deadline ? strings.deletionPendingBanner(deadline) : strings.deletionPendingBannerNoDate
          }
          testID={deletionTestID}
        />
      )}
      {isIncarnationMismatch && (
        <NoticeBanner
          tone="warning"
          message={strings.cloudIncarnationMismatchBanner}
          testID={incarnationMismatchTestID}
        />
      )}
      {deletionAction}
      {incarnationRecoveryActions}
      {lastSyncError && !isIncarnationMismatch && (
        <NoticeBanner tone="warning" message={strings.syncErrorPrefix(lastSyncError)} />
      )}
    </Stack>
  );
}

interface IncarnationMismatchRecoveryActionsProps {
  disabled?: boolean;
  onExportBackup: () => void;
  onKeepLocalOnly: () => void;
  exportTestID?: string;
  keepLocalTestID?: string;
}

export function IncarnationMismatchRecoveryActions({
  disabled,
  onExportBackup,
  onKeepLocalOnly,
  exportTestID,
  keepLocalTestID,
}: IncarnationMismatchRecoveryActionsProps) {
  return (
    <Inline gap="sm" wrap>
      <AppButton
        variant="secondary"
        disabled={disabled}
        onPress={onExportBackup}
        testID={exportTestID}
      >
        {strings.exportBackupForGenerationPause}
      </AppButton>
      <AppButton
        variant="secondary"
        disabled={disabled}
        onPress={onKeepLocalOnly}
        testID={keepLocalTestID}
      >
        {strings.keepLocalOnlyAfterGenerationPause}
      </AppButton>
    </Inline>
  );
}
