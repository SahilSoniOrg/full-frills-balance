import { Icon } from '@/src/components/core';
import { WorkplaceSettingsView } from '@/src/features/settings/components/WorkplaceSettingsView';
import type { WorkplaceSettingsViewModel } from '@/src/features/settings/hooks/useWorkplaceSettingsViewModel';
import { DEFAULT_COPY_TONE_ID, setActiveCopyTone } from '@/src/constants/copy/copyTone';
import { preferences } from '@/src/services/preferences';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import { fireEvent } from '@testing-library/react-native';
import { Text } from 'react-native';

jest.mock('@/src/features/accounts', () => ({ CurrencySelector: () => null }));
jest.mock('@/src/hooks/reduced-motion-animation', () => ({
  animateValue: ({
    value,
    toValue,
  }: {
    value: { setValue: (v: number) => void };
    toValue: number;
  }) => value.setValue(toValue),
}));

type SyncControls = Pick<
  WorkplaceSettingsViewModel,
  | 'isWorkplaceSynced'
  | 'syncMode'
  | 'lastSyncedAt'
  | 'lastSyncError'
  | 'syncPausedReason'
  | 'cloudDeletionExpiresAt'
  | 'openConflictCount'
  | 'isSyncing'
  | 'isRestoringCloud'
  | 'isKeepingLocalOnly'
  | 'onChangeSyncMode'
  | 'onRetrySync'
  | 'onRestoreCloudWorkplace'
  | 'onExportBackupForGenerationPause'
  | 'onKeepLocalOnlyAfterGenerationPause'
  | 'onReviewSyncConflicts'
>;

function makeSync(overrides: Partial<SyncControls> = {}): SyncControls {
  return {
    isWorkplaceSynced: false,
    syncMode: 'off',
    lastSyncedAt: null,
    lastSyncError: null,
    syncPausedReason: null,
    cloudDeletionExpiresAt: null,
    openConflictCount: 0,
    isSyncing: false,
    isRestoringCloud: false,
    isKeepingLocalOnly: false,
    onChangeSyncMode: jest.fn().mockResolvedValue(undefined),
    onRetrySync: jest.fn().mockResolvedValue(undefined),
    onRestoreCloudWorkplace: jest.fn().mockResolvedValue(undefined),
    onExportBackupForGenerationPause: jest.fn(),
    onKeepLocalOnlyAfterGenerationPause: jest.fn().mockResolvedValue(undefined),
    onReviewSyncConflicts: jest.fn(),
    ...overrides,
  } as SyncControls;
}

const mockVm: WorkplaceSettingsViewModel = {
  activeWorkplace: {
    id: asWorkplaceId('home'),
    name: 'Personal',
    icon: Icon.Briefcase,
    defaultCurrencyCode: 'USD',
  },
  workplaceCurrency: 'USD',
  currencies: [],
  onUpdateCurrency: jest.fn(),
  safeToSpendDays: 30,
  setSafeToSpendDays: jest.fn(),
  autoSettlePeopleBalances: false,
  setAutoSettlePeopleBalances: jest.fn(),
  ...makeSync(),
  updateWorkplaceDetails: jest.fn(),
  deleteWorkplace: jest.fn(),
  removeFromThisDevice: jest.fn(),
  requestCloudDeletionReview: jest.fn().mockResolvedValue(undefined),
  deletingWorkplaceId: null,
};

describe('WorkplaceSettingsView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    preferences.update({ copyTone: DEFAULT_COPY_TONE_ID });
  });

  afterEach(() => {
    setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    preferences.update({ copyTone: DEFAULT_COPY_TONE_ID });
  });

  it('renders friendly copy without Classic jargon by default', () => {
    const view = render(<WorkplaceSettingsView vm={mockVm} />);

    expect(view.getByText('Space settings')).toBeTruthy();
    expect(
      view.getByText(
        'Switch or create spaces from the sidebar. These settings apply to the current space.',
      ),
    ).toBeTruthy();
    expect(view.getByText('Current space')).toBeTruthy();
    expect(view.getByText('Rename this space or change its icon')).toBeTruthy();
    expect(view.getByText('Delete space')).toBeTruthy();
    expect(view.getByText('Permanently delete this space and its records')).toBeTruthy();
    expect(view.queryByTestId('workplace-review-sync-conflicts')).toBeNull();

    const visibleText = view
      .UNSAFE_getAllByType(Text)
      .map(node => node.children.filter(c => typeof c === 'string').join(''))
      .join('\n');
    expect(visibleText).not.toMatch(/\b(workplaces?|books|journals?|receivables?|payables?)\b/i);
  });

  it('switches copy when Classic wording is selected', () => {
    setActiveCopyTone('classic');
    preferences.update({ copyTone: 'classic' });
    const view = render(<WorkplaceSettingsView vm={mockVm} />);

    expect(view.getByText('Workplace settings')).toBeTruthy();
    expect(view.getByText('Current workplace')).toBeTruthy();
    expect(view.getByText('Delete workplace')).toBeTruthy();
    expect(view.getByText('Permanently delete this workplace and its books')).toBeTruthy();
  });

  it('shows per-Device Automatic/Off controls, last-sync status, error banner, retry button, and open conflict count for synced spaces', () => {
    const onReviewSyncConflicts = jest.fn();
    const onChangeSyncMode = jest.fn().mockResolvedValue(undefined);
    const onRetrySync = jest.fn().mockResolvedValue(undefined);
    const view = render(
      <WorkplaceSettingsView
        vm={{
          ...mockVm,
          ...makeSync({
            isWorkplaceSynced: true,
            syncMode: 'automatic',
            lastSyncedAt: 1796295000000,
            lastSyncError: 'Connection lost',
            openConflictCount: 3,
            onChangeSyncMode,
            onRetrySync,
            onReviewSyncConflicts,
          }),
        }}
      />,
    );

    expect(view.getByText('Sync on this device')).toBeTruthy();
    expect(view.getByText('Sync status')).toBeTruthy();
    expect(view.getByText(/Last synced/i)).toBeTruthy();
    expect(view.getByText('Sync error: Connection lost')).toBeTruthy();
    expect(view.getByText('Review sync issues')).toBeTruthy();
    expect(view.getByText('3 sync issues need review')).toBeTruthy();
    expect(view.getByText('3')).toBeTruthy();

    fireEvent(view.getByTestId('workplace-sync-mode-control'), 'layout', {
      nativeEvent: { layout: { width: 300, height: 40 } },
    });
    fireEvent.press(view.getByTestId('workplace-sync-mode-control-item-off'));
    expect(onChangeSyncMode).toHaveBeenCalledWith('off');

    fireEvent.press(view.getByTestId('workplace-sync-retry-button'));
    expect(onRetrySync).toHaveBeenCalledTimes(1);

    fireEvent.press(view.getByTestId('workplace-review-sync-conflicts'));
    expect(onReviewSyncConflicts).toHaveBeenCalledTimes(1);
  });

  it('renders distinct Remove from this Device and Delete from cloud and this Device actions', () => {
    const removeFromThisDevice = jest.fn();
    const requestCloudDeletionReview = jest.fn().mockResolvedValue(undefined);

    const view = render(
      <WorkplaceSettingsView
        vm={{
          ...mockVm,
          ...makeSync({ isWorkplaceSynced: true, syncMode: 'automatic' }),
          removeFromThisDevice,
          requestCloudDeletionReview,
        }}
      />,
    );

    expect(view.getByText('Remove from this Device')).toBeTruthy();
    expect(view.getByText('Delete from cloud and this Device')).toBeTruthy();

    fireEvent.press(view.getByTestId(`workplace-remove-device-${mockVm.activeWorkplace.id}`));
    expect(removeFromThisDevice).toHaveBeenCalledTimes(1);

    fireEvent.press(view.getByTestId(`workplace-delete-cloud-${mockVm.activeWorkplace.id}`));
    expect(requestCloudDeletionReview).toHaveBeenCalledTimes(1);
  });

  it('shows pending cloud deletion banner with Owner restore button and cloud expired local-only banner', () => {
    const onRestoreCloudWorkplace = jest.fn().mockResolvedValue(undefined);
    const pendingView = render(
      <WorkplaceSettingsView
        vm={{
          ...mockVm,
          ...makeSync({
            isWorkplaceSynced: true,
            syncMode: 'automatic',
            syncPausedReason: 'deletion_pending',
            cloudDeletionExpiresAt: Date.UTC(2027, 0, 3),
            onRestoreCloudWorkplace,
          }),
        }}
      />,
    );

    expect(pendingView.getByTestId('workplace-deletion-pending-card')).toBeTruthy();
    fireEvent.press(pendingView.getByTestId('workplace-restore-cloud-button'));
    expect(onRestoreCloudWorkplace).toHaveBeenCalledTimes(1);

    const expiredView = render(
      <WorkplaceSettingsView
        vm={{
          ...mockVm,
          ...makeSync({ syncPausedReason: 'cloud_expired' }),
        }}
      />,
    );
    expect(expiredView.getByTestId('workplace-cloud-expired-banner')).toBeTruthy();
  });

  it('shows incarnation mismatch recovery actions without enabling retry sync', () => {
    const onExportBackupForGenerationPause = jest.fn();
    const onKeepLocalOnlyAfterGenerationPause = jest.fn().mockResolvedValue(undefined);
    const view = render(
      <WorkplaceSettingsView
        vm={{
          ...mockVm,
          ...makeSync({
            isWorkplaceSynced: true,
            syncMode: 'automatic',
            syncPausedReason: 'incarnation_mismatch',
            lastSyncError: 'Cloud data identity is unknown on this device.',
            onExportBackupForGenerationPause,
            onKeepLocalOnlyAfterGenerationPause,
          }),
        }}
      />,
    );

    expect(view.getByTestId('workplace-incarnation-mismatch-banner')).toBeTruthy();
    expect(view.getByTestId('workplace-sync-retry-button')).toBeDisabled();
    fireEvent.press(view.getByTestId('workplace-incarnation-export-backup'));
    expect(onExportBackupForGenerationPause).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByTestId('workplace-incarnation-keep-local'));
    expect(onKeepLocalOnlyAfterGenerationPause).toHaveBeenCalledTimes(1);
  });
});
