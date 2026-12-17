import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import type { IncrementalSyncRunResult } from '@/src/services/sync';

type SyncOutcomeSeverity = 'warning' | 'info' | 'success';

interface SyncOutcomeNotice {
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
  if (result.skippedReason === 'installation_revoked') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.installationRevokedError };
  }
  if (result.skippedReason === 'auth_required') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.authRequiredToSync };
  }
  if (result.skippedReason === 'owner_unknown') {
    return { severity: 'warning', message: syncProjectionCopy().ownerUnknown };
  }
  if (result.skippedReason === 'account_mismatch') {
    return { severity: 'warning', message: syncProjectionCopy().accountMismatch };
  }
  if (result.skippedReason === 'deletion_pending') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel };
  }
  if (result.skippedReason === 'cloud_expired') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel };
  }
  if (result.skippedReason === 'not_configured') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.notConfigured };
  }
  if (result.skippedReason === 'not_synced') {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.syncStatusUnavailable };
  }
  if (result.errorMessage || result.retryRequested) {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.syncErrorStatus };
  }
  const conflicts = conflictCount(result);
  const validationFailures = result.pushedValidationFailureCount;
  if (conflicts > 0 && validationFailures > 0) {
    return {
      severity: 'warning',
      message: CLOUD_ACCOUNT_STRINGS.syncConflictsAndValidationNotice(
        conflicts,
        validationFailures,
      ),
    };
  }
  if (conflicts > 0) {
    return { severity: 'warning', message: CLOUD_ACCOUNT_STRINGS.syncConflictsNotice(conflicts) };
  }
  if (validationFailures > 0) {
    return {
      severity: 'warning',
      message: CLOUD_ACCOUNT_STRINGS.syncValidationNotice(validationFailures),
    };
  }
  return { severity: 'success', message: successMessage };
}
