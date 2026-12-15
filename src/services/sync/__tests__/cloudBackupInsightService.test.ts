import { cloudBackupInsightService as service } from '../cloudBackupInsightService';
import { cloudAuthService } from '../CloudAuthService';
import { isSupabaseConfigured } from '../supabaseClient';
import { insightService } from '@/src/services/insight/InsightService';
import { preferences } from '@/src/services/preferences';
import { asWorkplaceId } from '@/src/types/ids';

jest.mock('../CloudAuthService', () => ({
  cloudAuthService: { getSession: jest.fn(), subscribeToAuthStateChange: jest.fn() },
}));
jest.mock('../supabaseClient', () => ({ isSupabaseConfigured: jest.fn() }));
jest.mock('@/src/services/insight/InsightService', () => ({
  insightService: { dismissPattern: jest.fn(), undismissPattern: jest.fn() },
}));
jest.mock('@/src/services/preferences', () => ({
  preferences: { insights: { dismissedPatternIds: jest.fn() } },
}));
const workplace = asWorkplaceId('11111111-1111-4111-8111-111111111111');
let dismissed: string[];
let authChange: (session: null | object) => void;

beforeEach(() => {
  jest.clearAllMocks();
  dismissed = [];
  jest.mocked(isSupabaseConfigured).mockReturnValue(true);
  jest.mocked(preferences.insights.dismissedPatternIds).mockImplementation(() => dismissed);
  jest.mocked(cloudAuthService.getSession).mockResolvedValue(null);
  jest.mocked(cloudAuthService.subscribeToAuthStateChange).mockImplementation(listener => {
    authChange = listener as typeof authChange;
    return jest.fn();
  });
  jest.mocked(insightService.dismissPattern).mockImplementation(async (_wp, id) => {
    dismissed.push(id);
  });
  jest.mocked(insightService.undismissPattern).mockImplementation(async (_wp, id) => {
    dismissed = dismissed.filter(item => item !== id);
  });
});

test('moves the prompt between active and dismissed, then hides it when signed in', async () => {
  const listener = jest.fn();
  const unsubscribe = service.subscribe(listener);
  await Promise.resolve();
  expect(service.observe(workplace, false)[0]?.id).toBe('cloud-backup-prompt');
  await service.dismiss(workplace, 'cloud-backup-prompt');
  expect(service.observe(workplace, false)).toHaveLength(0);
  expect(service.observe(workplace, true)).toHaveLength(1);
  await service.restore(workplace, 'cloud-backup-prompt');
  expect(service.observe(workplace, false)).toHaveLength(1);
  authChange({});
  expect(service.observe(workplace, false)).toHaveLength(0);
  expect(listener).toHaveBeenCalled();
  unsubscribe();
});

test('handles missing configuration and rejected session checks', async () => {
  jest.mocked(isSupabaseConfigured).mockReturnValueOnce(false);
  let unsubscribe = service.subscribe(jest.fn());
  expect(service.observe(workplace, false)).toHaveLength(0);
  unsubscribe();
  jest.mocked(cloudAuthService.getSession).mockRejectedValueOnce(new Error('offline'));
  unsubscribe = service.subscribe(jest.fn());
  await Promise.resolve();
  await Promise.resolve();
  expect(service.observe(workplace, false)).toHaveLength(0);
  unsubscribe();
});
