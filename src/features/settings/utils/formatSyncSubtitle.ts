import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncHealthLabel, type WorkplaceSyncHealth } from '@/src/hooks/useSyncStatus';

export function formatSyncSubtitle(
  health: WorkplaceSyncHealth | undefined,
  lastSyncedAt: number | null,
): string {
  const status = health ? syncHealthLabel(health) : CLOUD_ACCOUNT_STRINGS.syncStatusUnavailable;
  if (lastSyncedAt === null || health === 'local_only' || health === 'never_synced') return status;
  return [
    status,
    CLOUD_ACCOUNT_STRINGS.lastSyncedLabel(new Date(lastSyncedAt).toLocaleString()),
  ].join(' · ');
}
