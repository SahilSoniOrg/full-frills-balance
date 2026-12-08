import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { IncrementalSyncRunResult } from '@/src/services/sync';

export type SyncOutcomeSeverity = 'warning' | 'info' | 'success';

export interface SyncOutcomeNotice {
  severity: SyncOutcomeSeverity;
  message: string;
}

function conflictCount(result: IncrementalSyncRunResult): number {
  return result.pushedConflictCount + result.pullConflictCount;
}

/** Maps a sync run to the notice shown to the user. */
export function syncOutcomeNotice(
  result: IncrementalSyncRunResult,
  successMessage: string,
): SyncOutcomeNotice {
  if (result.skippedReason === 'sync_off') {
    return { severity: 'info', message: CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel };
  }
  if (result.skippedReason === 'auth_required') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.authRequiredToSync };
  }
  if (result.skippedReason === 'deletion_pending') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel };
  }
  if (result.skippedReason === 'cloud_expired') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel };
  }
  if (result.skippedReason === 'incarnation_mismatch') {
    return {
      severity: 'warning',
      message: CLOUD_ACCOUNT_STRINGS.cloudIncarnationMismatchStatusLabel,
    };
  }

  const conflicts = conflictCount(result);
  if (conflicts > 0) {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.syncConflictsNotice(conflicts) };
  }
  return { severity: 'success', message: successMessage };
}
