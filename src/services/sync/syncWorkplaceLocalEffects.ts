import { snapshotService } from '@/src/data/cache/SnapshotService';
import { logger } from '@/src/services/observability/logger';
import { preferences } from '@/src/services/preferences';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import type { WorkplaceId } from '@/src/types/ids';
import type { SyncWorkplaceSettingsPayload } from '@/src/domain/sync/records';
import { toProjectableSyncedSettings } from '@/src/data/repositories/syncedWorkplaceSettings';

export function applySyncWorkplaceLocalEffects(
  workplaceId: WorkplaceId,
  options: {
    updatedSettings?: SyncWorkplaceSettingsPayload | null;
    clearCaches: boolean;
    flushRebuilds: boolean;
    logLabel: string;
  },
): void {
  if (options.updatedSettings) {
    preferences.workplace.projectSyncedSettings(
      workplaceId,
      toProjectableSyncedSettings(options.updatedSettings),
    );
  }
  if (options.clearCaches) {
    reactiveDataService.clearCache(workplaceId);
    if (snapshotService.clearSnapshotsForWorkplace(workplaceId)) {
      snapshotService.resumeSnapshotsForWorkplace(workplaceId);
    }
  }
  if (options.flushRebuilds) {
    void rebuildQueueService.flush().catch(error => {
      logger.warn(`[Sync] ${options.logLabel} balance rebuild flush failed`, {
        workplaceId,
        error,
      });
    });
  }
}
