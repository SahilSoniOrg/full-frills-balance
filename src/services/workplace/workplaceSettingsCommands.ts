import {
  workplaceSettingsRepository,
  type WorkplaceSettingsUpdater,
} from '@/src/data/repositories/WorkplaceSettingsRepository';
import type { SyncedWorkplaceSettings } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { WorkplaceId } from '@/src/types/ids';

export function patchWorkplaceSettings(
  workplaceId: WorkplaceId,
  updater: WorkplaceSettingsUpdater,
): Promise<SyncedWorkplaceSettings> {
  return workplaceSettingsRepository.patch(workplaceId, updater);
}
