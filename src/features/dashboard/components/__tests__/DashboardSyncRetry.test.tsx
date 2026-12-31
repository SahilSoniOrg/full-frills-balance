import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@/src/testing/render';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { ownerAccessCopy } from '@/src/constants/copy/domains/ownerAccessCopy';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import type { WorkplaceAccess } from '@/src/contexts/WorkplaceAccessContext';
import type { WorkplaceId } from '@/src/types/ids';
import { DashboardScreenView } from '../DashboardScreenView';

const mockSyncNow = jest.fn();
let mockSyncHealth = 'error';
let mockIsSynced = true;
let mockAccessMap = new Map<WorkplaceId, WorkplaceAccess>();
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useOptionalWorkplace: () => ({ workplaceId: 'home' }),
}));
jest.mock('@/src/contexts/WorkplaceAccessContext', () => ({
  useWorkplaceAccessMap: () => mockAccessMap,
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  useGlobalSyncStatus: () => ({ observation: 'ready' }),
  useWorkplaceSyncStatus: () => ({
    health: mockSyncHealth,
    recoveryCount: mockSyncHealth === 'conflicted' ? 2 : 0,
    isSynced: mockIsSynced,
    isSyncing: false,
  }),
}));
jest.mock('@/src/services/sync', () => ({
  workplaceSyncWorker: { syncNow: (...args: unknown[]) => mockSyncNow(...args) },
  isSyncError: (error: unknown, code: string) =>
    error instanceof Error && 'code' in error && error.code === code,
}));
jest.mock('@/src/features/dashboard/hooks/useDashboardFeatureActions', () => ({
  useDashboardFeatureActions: () => ({}),
}));
jest.mock('@/src/features/dashboard/mappers/SafeToSpendMapper', () => ({
  mapSafeToSpendViewModel: () => ({}),
}));
jest.mock('@/src/components/layout', () => ({
  ScreenWithChrome: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/src/components/journal/JournalEntryListView', () => ({
  JournalEntryListView: ({ ListHeaderComponent }: { ListHeaderComponent: React.ReactNode }) =>
    ListHeaderComponent,
}));
jest.mock('../SafeToSpendCard', () => ({ SafeToSpendCard: () => null }));
jest.mock('../SafeToSpendExplanationModal', () => ({ SafeToSpendExplanationModal: () => null }));
jest.mock('../SafeToSpendLegendModal', () => ({ SafeToSpendLegendModal: () => null }));
jest.mock('@/src/features/dashboard/components/PlannedPaymentsSection', () => ({
  PlannedPaymentsSection: () => null,
}));
jest.mock('@/src/features/journal', () => ({ JournalListModals: () => null }));

beforeEach(() => {
  mockSyncHealth = 'error';
  mockIsSynced = true;
  mockAccessMap = new Map();
  mockSyncNow.mockReset();
});

it.each([
  ['installation_revoked', strings.installationRevokedError],
  ['sync_off', syncProjectionCopy().retryFailed],
])('reports the %s result from manual sync', async (skippedReason, message) => {
  mockSyncNow.mockResolvedValue({ skippedReason });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  render(
    <DashboardScreenView
      {...({
        hasCompletedOnboarding: true,
        recentJournalEntries: { items: [] },
        plannedOccurrences: { items: [] },
        explanationModalState: { visible: false },
        legendModalState: { selectedItem: null },
        chrome: {},
      } as unknown as React.ComponentProps<typeof DashboardScreenView>)}
    />,
  );
  fireEvent.press(screen.getByText(strings.dashboardRetryAction));
  await waitFor(() => expect(alert).toHaveBeenCalledWith(strings.dashboardErrorTitle, message));
  alert.mockRestore();
});

it.each<[WorkplaceAccess, string, string]>([
  ['owner_unknown', 'dashboard-sync-owner-unknown-banner', ownerAccessCopy().ownerUnknown],
  ['account_mismatch', 'dashboard-sync-account-mismatch-banner', ownerAccessCopy().accountMismatch],
  ['signed_out', 'dashboard-sync-auth-banner', strings.dashboardAuthBody],
])('shows non-blocking dashboard indication for %s access', (access, testID, expectedText) => {
  mockSyncHealth = 'synced';
  mockAccessMap = new Map([['home' as WorkplaceId, access]]);
  render(
    <DashboardScreenView
      {...({
        hasCompletedOnboarding: true,
        recentJournalEntries: { items: [] },
        plannedOccurrences: { items: [] },
        explanationModalState: { visible: false },
        legendModalState: { selectedItem: null },
        chrome: {},
      } as unknown as React.ComponentProps<typeof DashboardScreenView>)}
    />,
  );
  expect(screen.getByTestId(testID)).toBeTruthy();
  expect(screen.getByText(expectedText)).toBeTruthy();
});

it('keeps the review action available after Later', () => {
  mockSyncHealth = 'conflicted';
  render(
    <DashboardScreenView
      {...({
        hasCompletedOnboarding: true,
        recentJournalEntries: { items: [] },
        plannedOccurrences: { items: [] },
        explanationModalState: { visible: false },
        legendModalState: { selectedItem: null },
        chrome: {},
      } as unknown as React.ComponentProps<typeof DashboardScreenView>)}
    />,
  );

  expect(screen.getByText(/We saved 2 local changes/)).toBeTruthy();
  fireEvent.press(screen.getByText('Later'));
  expect(screen.getByText('2 local changes need review')).toBeTruthy();
  expect(screen.getByText('Review changes')).toBeTruthy();
  expect(screen.queryByText('Later')).toBeNull();
});
it('explains local access after remote removal', () => {
  mockSyncHealth = 'installation_revoked';
  render(
    <DashboardScreenView
      {...({
        hasCompletedOnboarding: true,
        recentJournalEntries: { items: [] },
        plannedOccurrences: { items: [] },
        explanationModalState: { visible: false },
        legendModalState: { selectedItem: null },
        chrome: {},
      } as unknown as React.ComponentProps<typeof DashboardScreenView>)}
    />,
  );

  expect(screen.getByText('This device was removed')).toBeTruthy();
  expect(screen.getByText(/still use this Space locally/)).toBeTruthy();
});
