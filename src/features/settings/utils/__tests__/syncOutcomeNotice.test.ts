import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import type { IncrementalSyncRunResult } from '@/src/services/sync';
import { asWorkplaceId } from '@/src/types/ids';

function result(overrides: Partial<IncrementalSyncRunResult> = {}): IncrementalSyncRunResult {
  return {
    workplaceId: asWorkplaceId('11111111-1111-4111-8111-111111111111'),
    skippedReason: null,
    pushedAppliedCount: 1,
    pushedDuplicateCount: 0,
    pushedConvergedCount: 0,
    pushedConflictCount: 0,
    pushedHeldCount: 0,
    pushedValidationFailureCount: 0,
    pulledEntryCount: 0,
    pullConflictCount: 0,
    checkpoint: 4,
    ...overrides,
  };
}

describe('syncOutcomeNotice', () => {
  it('reports a plain success only when the run has no conflicts or validation failures', () => {
    expect(syncOutcomeNotice(result(), CLOUD_ACCOUNT_STRINGS.syncSuccess)).toEqual({
      severity: 'success',
      message: CLOUD_ACCOUNT_STRINGS.syncSuccess,
    });
  });

  it('surfaces push and pull conflicts instead of a success notice', () => {
    const notice = syncOutcomeNotice(
      result({ pushedConflictCount: 1, pullConflictCount: 2 }),
      CLOUD_ACCOUNT_STRINGS.syncSuccess,
    );
    expect(notice.severity).toBe('warning');
    expect(notice.message).toBe(CLOUD_ACCOUNT_STRINGS.syncConflictsNotice(3));
    expect(notice.message).not.toBe(CLOUD_ACCOUNT_STRINGS.syncSuccess);
  });

  it('surfaces validation failures', () => {
    expect(
      syncOutcomeNotice(result({ pushedValidationFailureCount: 1 }), 'Workplace synced.'),
    ).toEqual({
      severity: 'warning',
      message: CLOUD_ACCOUNT_STRINGS.syncValidationNotice(1),
    });
  });

  it('surfaces conflicts and validation failures together', () => {
    expect(
      syncOutcomeNotice(
        result({ pushedConflictCount: 2, pushedValidationFailureCount: 1 }),
        CLOUD_ACCOUNT_STRINGS.syncSuccess,
      ),
    ).toEqual({
      severity: 'warning',
      message: CLOUD_ACCOUNT_STRINGS.syncConflictsAndValidationNotice(2, 1),
    });
  });

  it('keeps skip reasons ahead of conflict counts', () => {
    expect(
      syncOutcomeNotice(result({ skippedReason: 'sync_off', pushedConflictCount: 4 }), 'ok', {
        handleSyncOff: true,
      }),
    ).toEqual({ severity: 'info', message: CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel });
  });
});
