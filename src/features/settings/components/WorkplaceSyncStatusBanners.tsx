import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import type { SyncPausedReason } from '@/src/services/sync';
import type { ReactNode } from 'react';

interface WorkplaceSyncStatusBannersProps {
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  lastSyncError?: string | null;
  expiredTestID?: string;
  deletionTestID?: string;
  deletionAction?: ReactNode;
}

export function WorkplaceSyncStatusBanners({
  syncPausedReason,
  cloudDeletionExpiresAt,
  lastSyncError,
  expiredTestID,
  deletionTestID,
  deletionAction,
}: WorkplaceSyncStatusBannersProps) {
  const isRevoked = syncPausedReason === 'installation_revoked';
  const isDeletionPending = syncPausedReason === 'deletion_pending';
  const isCloudExpired = syncPausedReason === 'cloud_expired';
  const deadline =
    cloudDeletionExpiresAt != null ? new Date(cloudDeletionExpiresAt).toLocaleDateString() : null;
  if (!isRevoked && !isDeletionPending && !isCloudExpired && !lastSyncError) return null;

  return (
    <Stack gap="xs">
      {isRevoked && <NoticeBanner tone="warning" message={strings.installationRevokedError} />}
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
      {deletionAction}
      {lastSyncError && (
        <NoticeBanner tone="warning" message={strings.syncErrorPrefix(lastSyncError)} />
      )}
    </Stack>
  );
}
