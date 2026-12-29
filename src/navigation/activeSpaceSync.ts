import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import {
  syncHealthLabel,
  type GlobalSyncStatus,
  type WorkplaceSyncHealth,
} from '@/src/hooks/useSyncStatus';
import { Icon } from '@/src/types/domainIcons';
import type { WorkplaceId } from '@/src/types/ids';

export function activeSpaceSync(sync: GlobalSyncStatus, id?: WorkplaceId) {
  const status = id && sync.observation === 'ready' ? sync.byWorkplace.get(id) : undefined;
  const health = sync.observation === 'ready' ? (status?.health ?? 'local_only') : sync.observation;
  const label =
    health === 'loading'
      ? syncProjectionCopy().checking
      : sync.observation === 'error'
        ? syncProjectionCopy().unavailable
        : syncHealthLabel(health);
  // A retry can run while an earlier failure still needs attention.
  const busy = health === 'loading' || health === 'syncing' || !!status?.isSyncing;
  const badge = syncBadge(health);
  return { status, label, busy, ...badge };
}

function syncBadge(health: WorkplaceSyncHealth | 'loading') {
  switch (health) {
    case 'local_only':
      return { icon: Icon.Menu, tone: 'textSecondary' } as const;
    case 'loading':
    case 'syncing':
      return { icon: Icon.Refresh, tone: 'primary' } as const;
    case 'synced':
      return { icon: Icon.Check, tone: 'success' } as const;
    case 'pending':
    case 'never_synced':
      return { icon: Icon.Clock, tone: 'warning' } as const;
    case 'paused':
      return { icon: Icon.Pause, tone: 'textSecondary' } as const;
    default:
      return { icon: Icon.Alert, tone: 'error' } as const;
  }
}
