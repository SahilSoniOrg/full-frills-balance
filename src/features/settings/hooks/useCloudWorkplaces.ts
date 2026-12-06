import type { Dispatch, SetStateAction } from 'react';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import {
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
  workplaceSyncWorker,
  type DeviceEnrollment,
  type SignOutWorkSummary,
} from '@/src/services/sync';
import type { WorkplaceId } from '@/src/types/ids';

export function useCloudWorkplaces({
  enrollment,
  pendingPublishWorkplaceId,
  setPendingPublishWorkplaceId,
  setSignOutReview,
  setError,
  run,
}: {
  enrollment: DeviceEnrollment | null;
  pendingPublishWorkplaceId: WorkplaceId | null;
  setPendingPublishWorkplaceId: Dispatch<SetStateAction<WorkplaceId | null>>;
  setSignOutReview: Dispatch<SetStateAction<SignOutWorkSummary | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  run: (action: () => Promise<string | void>) => Promise<void>;
}) {
  const requestPublishWorkplace = (workplaceId: WorkplaceId) => {
    setError(null);
    setSignOutReview(null);
    setPendingPublishWorkplaceId(workplaceId);
  };

  const cancelPublishWorkplace = () => {
    setPendingPublishWorkplaceId(null);
  };

  const confirmPublishWorkplace = () => {
    if (!pendingPublishWorkplaceId) return;
    const targetId = pendingPublishWorkplaceId;
    void run(async () => {
      await workplaceSnapshotSyncService.publishLocalWorkplace(targetId, {
        disclosureAccepted: true,
        enrollment: enrollment ?? undefined,
      });
      setPendingPublishWorkplaceId(null);
      return CLOUD_ACCOUNT_STRINGS.publishSuccess;
    });
  };

  const downloadCloudWorkplace = (workplaceId: WorkplaceId) => {
    void run(async () => {
      await workplaceSnapshotSyncService.downloadCloudWorkplace(workplaceId, {
        enrollment: enrollment ?? undefined,
        activate: true,
      });
      return CLOUD_ACCOUNT_STRINGS.downloadSuccess;
    });
  };

  const restoreCloudWorkplace = (workplaceId: WorkplaceId) => {
    void run(async () => {
      await workplaceCloudDeletionService.restoreCloudWorkplace(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      return CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess;
    });
  };

  const syncWorkplaceNow = (workplaceId: WorkplaceId) => {
    void run(async () => {
      const result = await workplaceSyncWorker.syncNow(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      return syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncSuccess, {
        handleSyncOff: true,
      }).message;
    });
  };

  return {
    requestPublishWorkplace,
    cancelPublishWorkplace,
    confirmPublishWorkplace,
    downloadCloudWorkplace,
    restoreCloudWorkplace,
    syncWorkplaceNow,
  };
}
