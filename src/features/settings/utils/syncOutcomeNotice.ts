import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { toast } from '@/src/services/feedback/alerts';
import type { IncrementalSyncRunResult } from '@/src/services/sync';

export type SyncOutcomeSeverity = 'warning' | 'info' | 'success';

export interface SyncOutcomeNotice {
  severity: SyncOutcomeSeverity;
  message: string;
}

/** Maps a sync run's skip reason to the notice shown to the user. */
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

export type SyncOutcomeDelivery = 'toast' | 'inline';

/** Applies the same sync-outcome mapper as toast (Workplace) or inline message (Cloud Account). */
export function deliverSyncOutcomeNotice(
  result: IncrementalSyncRunResult,
  successMessage: string,
  delivery: SyncOutcomeDelivery,
  options?: { handleSyncOff?: boolean; handleAuthRequired?: boolean },
): string | undefined {
  const notice = syncOutcomeNotice(result, successMessage, options);
  if (delivery === 'inline') {
    return notice.message;
  }
  if (notice.severity === 'warning') toast.warning(notice.message);
  else if (notice.severity === 'info') toast.info(notice.message);
  else toast.success(notice.message);
  return undefined;
}