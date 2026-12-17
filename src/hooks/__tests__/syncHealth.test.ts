import { computeSyncHealth } from '../useSyncStatus';

const healthy = {
  isSynced: true,
  syncMode: 'automatic' as const,
  syncPausedReason: null,
  lastSyncError: null,
  openConflictCount: 0,
  failedValidationCount: 0,
  pendingEditCount: 0,
  lastSyncedAt: 123,
  isSyncing: false,
};

it('only reports synced after a successful sync with no pending work', () => {
  expect(computeSyncHealth(healthy)).toBe('synced');
  expect(computeSyncHealth({ ...healthy, lastSyncedAt: null })).toBe('never_synced');
  expect(computeSyncHealth({ ...healthy, pendingEditCount: 1 })).toBe('pending');
});

it('distinguishes validation failures, conflicts, pauses and errors', () => {
  expect(computeSyncHealth({ ...healthy, failedValidationCount: 1 })).toBe('validation_failed');
  expect(computeSyncHealth({ ...healthy, openConflictCount: 1 })).toBe('conflicted');
  expect(computeSyncHealth({ ...healthy, syncMode: 'off' })).toBe('paused');
  expect(
    computeSyncHealth({ ...healthy, syncPausedReason: 'cloud_expired', isSynced: false }),
  ).toBe('cloud_expired');
  expect(computeSyncHealth({ ...healthy, lastSyncError: 'offline' })).toBe('error');
});

it('projects an installation revocation ahead of ordinary sync errors', () => {
  expect(
    computeSyncHealth({
      ...healthy,
      syncPausedReason: 'installation_revoked',
      lastSyncError: 'error',
    }),
  ).toBe('installation_revoked');
});
