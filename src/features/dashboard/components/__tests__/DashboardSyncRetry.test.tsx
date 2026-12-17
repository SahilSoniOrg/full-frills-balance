import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@/src/testing/render';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import { DashboardScreenView } from '../DashboardScreenView';

const mockSyncNow = jest.fn();
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useOptionalWorkplace: () => ({ workplaceId: 'home' }),
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  useGlobalSyncStatus: () => ({ observation: 'ready' }),
  useWorkplaceSyncStatus: () => ({ health: 'error', isSyncing: false }),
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
