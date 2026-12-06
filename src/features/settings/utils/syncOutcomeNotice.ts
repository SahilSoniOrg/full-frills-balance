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
  options?: { handleSyncOff?: boolean; handleAuthRequired?: boolean },
): SyncOutcomeNotice {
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

  const conflicts = conflictCount(result);
  const failures = result.pushedValidationFailureCount;
  if (conflicts > 0 && failures > 0) {
    return {
      severity: 'warning',
      message: CLOUD_ACCOUNT_STRINGS.syncConflictsAndValidationNotice(conflicts, failures),
    };
  }
  if (conflicts > 0) {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.syncConflictsNotice(conflicts) };
  }
  if (failures > 0) {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.syncValidationNotice(failures) };
  }
  return { severity: 'success', message: successMessage };
}
