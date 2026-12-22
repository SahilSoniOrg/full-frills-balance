import { transactionCaptureStrings } from '@/src/constants/copy/domains/transactionCaptureStrings';
import { fireEvent, render } from '@/src/testing/render';
import { WorkplaceId } from '@/src/types/ids';
import { TransactionInboxHeaderActions } from '../TransactionInboxHeaderActions';
import { TransactionInboxView } from '../TransactionInboxView';
import type { TransactionInboxViewModel } from '@/src/features/settings/hooks/useTransactionInboxViewModel';

function createVm(overrides: Partial<TransactionInboxViewModel> = {}): TransactionInboxViewModel {
  return {
    workplaceId: 'wp-1' as WorkplaceId,
    filter: 'dismissed',
    setFilter: jest.fn(),
    items: [],
    isLoading: false,
    isLoadingMore: false,
    error: null,
    retry: jest.fn(),
    hasMore: false,
    hasOlderMessages: false,
    handleLoadMore: jest.fn(),
    isRefreshing: false,
    isScanningOlder: false,
    handleRefresh: jest.fn().mockResolvedValue(undefined),
    handleLoadOlder: jest.fn().mockResolvedValue(undefined),
    handleDismiss: jest.fn().mockResolvedValue(undefined),
    handleUndismiss: jest.fn().mockResolvedValue(undefined),
    handleImport: jest.fn(),
    handleOpenJournal: jest.fn(),
    handleRepairOldUpiMerchants: jest.fn(),
    isRepairingOldUpiMerchants: false,
    showOldUpiMerchantRepair: false,
    selectedDuplicateItem: null,
    selectedEditReparseItem: null,
    isDuplicateModalVisible: false,
    isEditReparseModalVisible: false,
    handleOpenDuplicateModal: jest.fn(),
    handleCloseDuplicateModal: jest.fn(),
    handleDismissDuplicateModal: jest.fn(),
    handleOpenEditReparseModal: jest.fn(),
    handleCloseEditReparseModal: jest.fn(),
    handleDismissEditReparseModal: jest.fn(),
    handleOpenAttachToJournal: jest.fn(),
    handleDetachFromJournal: jest.fn(),
    handleMergeDuplicate: jest.fn(),
    handleSplitImport: jest.fn(),
    handleViewJournalFromDuplicate: jest.fn(),
    filterButtons: [
      { key: 'pending', label: 'Pending' },
      { key: 'processed', label: 'Processed' },
      { key: 'auto_posted', label: 'Auto-Posted' },
      { key: 'duplicates', label: 'Duplicates' },
      { key: 'failed', label: 'Failed' },
      { key: 'dismissed', label: 'Dismissed' },
    ],
    defaultCurrencyCode: 'INR',
    focusedItemIds: new Set(),
    focusedIndex: -1,
    focusKey: null,
    ...overrides,
  };
}

describe('TransactionInboxView', () => {
  it('renders the Dismissed filter chip and dismissed empty state', () => {
    const setFilter = jest.fn();
    const view = render(<TransactionInboxView vm={createVm({ setFilter })} />);

    expect(view.getByText('No dismissed items')).toBeTruthy();
    expect(
      view.getByText('Items you dismiss appear here so you can review or restore them.'),
    ).toBeTruthy();

    fireEvent.press(view.getByTestId('inbox-filter-dismissed'));
    expect(setFilter).toHaveBeenCalledWith('dismissed');
  });

  it('uses an icon button for Automatic capture so the header title fits on phones', () => {
    const onOpenCaptureWorkspace = jest.fn();
    const view = render(
      <TransactionInboxHeaderActions
        isRefreshing={false}
        onRefresh={jest.fn()}
        onOpenCaptureWorkspace={onOpenCaptureWorkspace}
      />,
    );

    const button = view.getByTestId('inbox-open-capture-workspace');
    expect(button.props.accessibilityLabel).toBe(transactionCaptureStrings.title);
    expect(view.queryByText(transactionCaptureStrings.title)).toBeNull();
    fireEvent.press(button);
    expect(onOpenCaptureWorkspace).toHaveBeenCalledTimes(1);
  });
});
