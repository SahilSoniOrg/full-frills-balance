import { fireEvent, render, screen } from '@/src/testing/render';
import { PrimaryNavigationHeader } from '../PrimaryNavigationHeader';
import { useGlobalSyncStatus, type WorkplaceSyncHealth } from '@/src/hooks/useSyncStatus';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';

const mockOpenDrawer = jest.fn();
jest.mock('../primaryNavigation', () => ({
  PRIMARY_NAVIGATION_TRIGGER_SIZE: 44,
  usePrimaryNavigation: () => ({ userName: 'Test User', openDrawer: mockOpenDrawer }),
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useOptionalWorkplace: () => ({ activeWorkplace: { id: 'home', name: 'Personal' } }),
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  ...jest.requireActual('@/src/hooks/useSyncStatus'),
  useGlobalSyncStatus: jest.fn(),
}));
jest.mock('@/src/hooks/use-reduced-motion', () => ({ useReducedMotion: jest.fn() }));

function setStatus(health: WorkplaceSyncHealth, isSyncing = false, observation = 'ready') {
  (useGlobalSyncStatus as jest.Mock).mockReturnValue({
    observation,
    configured: true,
    byWorkplace: new Map([
      ['home', { health, isSyncing }],
      ['other', { health: 'error', isSyncing: true }],
    ]),
  });
}

it.each([
  ['local_only', 'menu'],
  ['pending', 'clock'],
  ['never_synced', 'clock'],
  ['paused', 'pause'],
  ['synced', 'check'],
  ['auth_required', 'alert'],
  ['conflicted', 'alert'],
  ['error', 'alert'],
] as const)('shows the active Space badge for %s', (health, icon) => {
  setStatus(health);
  render(<PrimaryNavigationHeader />);
  expect(screen.getByTestId(`avatar-badge-${icon}`)).toBeTruthy();
  expect(screen.queryByTestId('avatar-sync-ring')).toBeNull();
});

it('tracks startup, sync, and completion without changing the drawer action', () => {
  setStatus('synced', false, 'loading');
  const view = render(<PrimaryNavigationHeader />);
  expect(screen.getByTestId('avatar-sync-ring')).toBeTruthy();
  setStatus('syncing', true);
  view.rerender(<PrimaryNavigationHeader />);
  expect(screen.getByTestId('avatar-sync-ring').props.style).toEqual(
    expect.arrayContaining([expect.objectContaining({ animationIterationCount: 'infinite' })]),
  );
  setStatus('synced');
  view.rerender(<PrimaryNavigationHeader />);
  expect(screen.queryByTestId('avatar-sync-ring')).toBeNull();
  fireEvent.press(screen.getByLabelText(/Open navigation drawer.*Personal.*Synced/));
  expect(mockOpenDrawer).toHaveBeenCalledTimes(1);
});

it('keeps failures visible during retries and respects reduced motion', () => {
  jest.mocked(useReducedMotion).mockReturnValue(true);
  setStatus('error', true);
  render(<PrimaryNavigationHeader />);
  expect(screen.getByTestId('avatar-badge-alert')).toBeTruthy();
  expect(screen.getByTestId('avatar-sync-ring').props.style).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ animationIterationCount: 'infinite' })]),
  );
});
