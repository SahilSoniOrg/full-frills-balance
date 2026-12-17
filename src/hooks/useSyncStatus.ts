import { useSyncExternalStore } from 'react';
import {
  getGlobalSyncStatus,
  subscribeGlobalSyncStatus,
  type GlobalSyncStatus,
  type WorkplaceSyncStatusSummary,
} from '@/src/services/sync/syncStatus';
import type { WorkplaceId } from '@/src/types/ids';

export * from '@/src/services/sync/syncStatus';

export function useGlobalSyncStatus(): GlobalSyncStatus {
  return useSyncExternalStore(subscribeGlobalSyncStatus, getGlobalSyncStatus, getGlobalSyncStatus);
}

export function useWorkplaceSyncStatus(
  workplaceId: WorkplaceId | undefined,
): WorkplaceSyncStatusSummary | null {
  const global = useGlobalSyncStatus();
  if (!workplaceId || global.observation !== 'ready') return null;
  return (
    global.byWorkplace.get(workplaceId) ?? {
      workplaceId,
      isSynced: false,
      cloudWorkplaceId: null,
      syncMode: 'off',
      syncPausedReason: null,
      cloudDeletionExpiresAt: null,
      lastSyncedAt: null,
      lastSyncError: null,
      openConflictCount: 0,
      failedValidationCount: 0,
      totalIssueCount: 0,
      pendingEditCount: 0,
      blockedByConflictCount: 0,
      isSyncing: false,
      health: 'local_only',
    }
  );
}
