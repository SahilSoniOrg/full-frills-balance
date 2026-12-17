import { cloudBackupInsightService as service } from '../cloudBackupInsightService';
import {
  getGlobalSyncStatus,
  subscribeGlobalSyncStatus,
  type WorkplaceSyncHealth,
  type WorkplaceSyncStatusSummary,
} from '@/src/services/sync/syncStatus';
import { insightService } from '@/src/services/insight/InsightService';
import { preferences } from '@/src/services/preferences';
import { asWorkplaceId } from '@/src/types/ids';

jest.mock('@/src/services/sync/syncStatus', () => ({
  getGlobalSyncStatus: jest.fn(),
  subscribeGlobalSyncStatus: jest.fn(() => jest.fn()),
}));
jest.mock('@/src/services/insight/InsightService', () => ({
  insightService: { dismissPattern: jest.fn(), undismissPattern: jest.fn() },
}));
jest.mock('@/src/services/preferences', () => ({
  preferences: { insights: { dismissedPatternIds: jest.fn() } },
}));

const workplace = asWorkplaceId('11111111-1111-4111-8111-111111111111');
let dismissed: string[];

beforeEach(() => {
  jest.clearAllMocks();
  dismissed = [];
  jest.mocked(preferences.insights.dismissedPatternIds).mockImplementation(() => dismissed);
  jest.mocked(insightService.dismissPattern).mockImplementation(async (_wp, id) => {
    dismissed.push(id);
  });
  jest.mocked(insightService.undismissPattern).mockImplementation(async (_wp, id) => {
    dismissed = dismissed.filter(item => item !== id);
  });
});

function status(observation: 'loading' | 'ready' | 'error', health?: WorkplaceSyncHealth) {
  jest.mocked(getGlobalSyncStatus).mockReturnValue({
    configured: true,
    observation,
    byWorkplace: new Map<typeof workplace, WorkplaceSyncStatusSummary>(
      health ? [[workplace, { health } as WorkplaceSyncStatusSummary]] : [],
    ),
    totalIssueCount: 0,
    totalPendingEditCount: 0,
    hasAuthRequired: false,
    hasAnyError: false,
    isAnySyncing: false,
  });
}

test('prompts for an observed local Space and supports dismissal', async () => {
  status('ready', 'local_only');
  const unsubscribe = service.subscribe(jest.fn());
  expect(subscribeGlobalSyncStatus).toHaveBeenCalled();
  expect(service.observe(workplace, false)[0]?.id).toBe('cloud-backup-prompt');
  await service.dismiss(workplace, 'cloud-backup-prompt');
  expect(service.observe(workplace, false)).toHaveLength(0);
  expect(service.observe(workplace, true)).toHaveLength(1);
  await service.restore(workplace, 'cloud-backup-prompt');
  expect(service.observe(workplace, false)).toHaveLength(1);
  unsubscribe();
});

test('does not infer local-only from unknown, missing, or synced state', () => {
  for (const [observation, health] of [
    ['loading', 'local_only'],
    ['error', 'local_only'],
    ['ready', undefined],
    ['ready', 'synced'],
  ] as const) {
    status(observation, health);
    expect(service.observe(workplace, false)).toHaveLength(0);
  }
});
