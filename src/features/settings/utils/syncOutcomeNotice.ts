import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { IncrementalSyncRunResult } from '@/src/services/sync';

export type SyncOutcomeSeverity = 'warning' | 'info' | 'success';

export interface SyncOutcomeNotice {
  severity: SyncOutcomeSeverity;
  message: string;
}

/** Maps a sync run's skip reason to the notice shown to the User. */
export function syncOutcomeNotice(
  result: IncrementalSyncRunResult,
  successMessage: string,
  options?: { handleSyncOff?: boolean; handleAuthRequired?: boolean },
): SyncOutcomeNotice {
  if (result.pausedForUnsupportedContract || result.skippedReason === 'update_required') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.updateRequiredToSync };
  }
  if (options?.handleSyncOff && result.skippedReason === 'sync_off') {
    return { severity: 'info', message: CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel };
  }
  if (options?.handleAuthRequired && result.skippedReason === 'auth_required') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.authRequiredToSync };
  }
  if (result.skippedReason === 'deletion_pending') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel };
  }
  if (result.skippedReason === 'cloud_expired') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel };
  }
  return { severity: 'success', message: successMessage };
}
