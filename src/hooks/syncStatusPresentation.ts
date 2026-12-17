import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import { syncHealthLabel, type GlobalSyncStatus, type WorkplaceSyncHealth } from './useSyncStatus';

// The most urgent Space determines the aggregate, independent of iteration order.
const priority: WorkplaceSyncHealth[] = [
  'owner_unknown',
  'cloud_expired',
  'deletion_pending',
  'installation_revoked',
  'auth_required',
  'conflicted',
  'validation_failed',
  'error',
  'paused',
  'never_synced',
  'pending',
  'syncing',
  'synced',
];

export function globalSyncLabel(sync: GlobalSyncStatus): string {
  const copy = syncProjectionCopy();
  if (sync.observation === 'loading') return copy.checking;
  if (sync.observation === 'error') return copy.unavailable;
  const statuses = Array.from(sync.byWorkplace.values(), item => item.health);
  const health = priority.find(item => statuses.includes(item));
  if (health === 'synced' && statuses.includes('local_only')) return copy.mixedLocal;
  return health
    ? syncHealthLabel(health)
    : statuses.includes('local_only')
      ? syncHealthLabel('local_only')
      : copy.connected;
}
