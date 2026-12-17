import React from 'react';
import { fireEvent, render, screen } from '@/src/testing/render';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import ManageSpacesView from '../ManageSpacesView';

const mockRetry = jest.fn();
let mockCloudError: string | null = null;
let mockRevoked = false;
jest.mock('../../hooks/useCloudAccountViewModel', () => ({
  useCloudAccountViewModel: () => ({
    unifiedWorkplaces: [],
    pendingDeletionWorkplaces: [],
    session: null,
    isLoading: false,
    error: null,
    cloudError: mockCloudError,
    cloudErrorRevoked: mockRevoked,
    retry: mockRetry,
  }),
}));
jest.mock('../CloudAccountSections', () => ({ CloudAccountSheets: () => null }));
jest.mock('../SettingsLayout', () => ({
  SettingsLayout: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({ useOptionalWorkplace: () => null }));
jest.mock('@/src/contexts/WorkplaceAccessContext', () => ({
  useWorkplaceAccessMap: () => new Map(),
}));
jest.mock('@/src/hooks/useObservable', () => ({
  useObservable: () => ({ data: [], error: null }),
}));
jest.mock('@/src/hooks/useSyncStatus', () => ({
  useGlobalSyncStatus: () => ({ observation: 'ready', byWorkplace: new Map() }),
}));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}) }));

beforeEach(() => {
  mockRetry.mockClear();
});

test('shows a revoked warning without a cloud load failure or retry', () => {
  mockCloudError = strings.installationRevokedError;
  mockRevoked = true;
  render(<ManageSpacesView />);
  expect(screen.getByText(strings.installationRevokedError)).toBeTruthy();
  expect(screen.queryByText(new RegExp(strings.cloudLoadFailed))).toBeNull();
  expect(screen.queryByText('Try again')).toBeNull();
});

test('allows retry after a transient cloud load failure', () => {
  mockCloudError = 'offline';
  mockRevoked = false;
  render(<ManageSpacesView />);
  expect(screen.getByText(`${strings.cloudLoadFailed} offline`)).toBeTruthy();
  fireEvent.press(screen.getByText('Try again'));
  expect(mockRetry).toHaveBeenCalledTimes(1);
});
