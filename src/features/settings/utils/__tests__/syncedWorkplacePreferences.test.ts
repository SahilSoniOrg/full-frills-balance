import { WorkplacePreferencesStore } from '@/src/services/preferences/WorkplacePreferencesStore';
import { sanitizeSyncedWorkplaceSettings } from '@/src/services/sync/workplaceSettingsSyncPayload';
import { asWorkplaceId } from '@/src/types/ids';

jest.mock('@/src/data/storage/storage', () => ({
  storage: {
    getString: jest.fn(),
    set: jest.fn(),
    remove: jest.fn(),
  },
}));

test('projects synced preferences with the same normalization as the sync payload', () => {
  const store = new WorkplacePreferencesStore();
  const workplaceId = asWorkplaceId('workplace-1');
  const settings = {
    automaticTransactionCapture: undefined,
    openCaptureMerchants: [' Coffee ', 'coffee', ''],
    dismissedPatternIds: ['one', 'one', ''],
  };

  store.projectSyncedSettings(workplaceId, settings);
  expect(store.getSnapshot(workplaceId)).toEqual(
    expect.objectContaining(sanitizeSyncedWorkplaceSettings(settings)),
  );
  expect(store.getSnapshot(workplaceId).automaticTransactionCapture).toBeUndefined();
  expect(store.getSnapshot(workplaceId).openCaptureMerchants).toEqual(['coffee']);
  expect(store.getSnapshot(workplaceId).dismissedPatternIds).toEqual(['one']);
});
