import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import type { IncrementalSyncRunResult } from '@/src/services/sync';
import { asWorkplaceId } from '@/src/types/ids';

function result(overrides: Partial<IncrementalSyncRunResult> = {}): IncrementalSyncRunResult {
  return {
    workplaceId: asWorkplaceId('11111111-1111-4111-8111-111111111111'),
    skippedReason: null,
    pushedConflictCount: 0,
    pushedValidationFailureCount: 0,
    pulledEntryCount: 0,
    pullConflictCount: 0,
    checkpoint: 4,
    ...overrides,
  };
}

describe('syncOutcomeNotice', () => {
  it('reports a plain success only when the run has no conflicts', () => {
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

  it('does not report success for failed or skipped runs', () => {
    for (const run of [
      result({ errorMessage: 'connection lost', retryRequested: true }),
      result({ errorMessage: 'invalid response' }),
      result({ skippedReason: 'not_configured' }),
      result({ skippedReason: 'not_synced' }),
    ]) {
      expect(syncOutcomeNotice(run, 'ok').severity).toBe('warning');
    }
  });

  it('keeps skip reasons ahead of conflict counts', () => {
    expect(
      syncOutcomeNotice(result({ skippedReason: 'sync_off', pushedConflictCount: 4 }), 'ok'),
    ).toEqual({ severity: 'info', message: CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel });
  });
});

it('explains that a removed installation cannot register again with its current identity', () => {
  const notice = syncOutcomeNotice(result({ skippedReason: 'installation_revoked' }), 'ok');
  expect(notice.message).toBe(CLOUD_ACCOUNT_STRINGS.installationRevokedError);
  expect(notice.message).toMatch(/removed.*cannot register again/i);
});
