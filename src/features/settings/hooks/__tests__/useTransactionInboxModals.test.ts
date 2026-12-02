import { act, renderHook } from '@testing-library/react-native';
import { useTransactionInboxModals } from '../useTransactionInboxModals';
import { showDetachFromJournalConfirm } from '@/src/components/transaction-capture/showDetachFromJournalConfirm';
import { JournalId, WorkplaceId } from '@/src/types/ids';
import { TransactionInboxItem } from '@/src/types/domainJournal';
import { smsService } from '@/src/services/sms-service';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { toast } from '@/src/services/feedback/alerts';

jest.mock('@/src/services/sms-service', () => ({
  smsService: {
    finalizeManualImport: jest.fn().mockResolvedValue(undefined),
    unlinkFromJournal: jest.fn().mockResolvedValue(undefined),
    findInboxRecord: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('@/src/services/analytics', () => ({
  analytics: {
    trackFeatureUsage: jest.fn(),
  },
}));

jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: {
    toJournalDetails: jest.fn(),
    toJournalSearch: jest.fn(),
  },
}));

jest.mock('@/src/services/feedback/alerts', () => ({
  confirm: { show: jest.fn() },
  showErrorAlert: jest.fn(),
  toast: {
    success: jest.fn(),
  },
}));

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({ defaultCurrencyCode: 'USD' }),
}));

jest.mock('@/src/hooks/useHourCyclePrefs', () => ({
  useHourCyclePrefs: () => ({ resolvedHourCycle: '12-hour' }),
}));

jest.mock('@/src/components/transaction-capture/showDetachFromJournalConfirm', () => ({
  showDetachFromJournalConfirm: jest.fn(),
}));

describe('useTransactionInboxModals', () => {
  const mockWorkplaceId = 'wp-1' as WorkplaceId;
  const mockHandleImport = jest.fn();

  const mockItem: TransactionInboxItem = {
    id: 'inbox-1',
    channel: 'sms',
    deviceSourceId: 'sms-src-1',
    senderAddress: 'HDFCBK',
    rawBody: 'Paid Rs 500 at Cafe',
    inputDate: 1786800000000,
    parseStatus: 'parsed',
    processingStatus: 'duplicate_flagged',
    parsedAmount: 500,
    parsedMerchant: 'Cafe',
    direction: 'debit',
    duplicateCandidate: {
      journalId: 'j-dup-1' as JournalId,
      journalDate: 1786800000000,
      description: 'Cafe Coffee',
      totalAmount: 500,
      currencyCode: 'INR',
      score: 0.9,
      reasons: ['Close in time'],
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('manages duplicate modal open and close state', () => {
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [mockItem],
        handleImport: mockHandleImport,
      }),
    );

    expect(result.current.selectedDuplicateItem).toBeNull();

    act(() => {
      result.current.handleOpenDuplicateModal(mockItem);
    });
    expect(result.current.selectedDuplicateItem).toEqual(mockItem);
    expect(result.current.isDuplicateModalVisible).toBe(true);

    act(() => {
      result.current.handleCloseDuplicateModal();
    });
    expect(result.current.isDuplicateModalVisible).toBe(false);
    expect(result.current.selectedDuplicateItem).toEqual(mockItem);

    act(() => {
      result.current.handleDismissDuplicateModal();
    });
    expect(result.current.selectedDuplicateItem).toBeNull();
  });

  it('manages edit re-parse modal open and close state', () => {
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [mockItem],
        handleImport: mockHandleImport,
      }),
    );

    expect(result.current.selectedEditReparseItem).toBeNull();

    act(() => {
      result.current.handleOpenEditReparseModal(mockItem);
    });
    expect(result.current.selectedEditReparseItem).toEqual(mockItem);
    expect(result.current.isEditReparseModalVisible).toBe(true);

    act(() => {
      result.current.handleCloseEditReparseModal();
    });
    expect(result.current.isEditReparseModalVisible).toBe(false);
    expect(result.current.selectedEditReparseItem).toEqual(mockItem);

    act(() => {
      result.current.handleDismissEditReparseModal();
    });
    expect(result.current.selectedEditReparseItem).toBeNull();
  });

  it('resolves the live item from items after list updates', () => {
    let items = [mockItem];
    const { result, rerender } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items,
        handleImport: mockHandleImport,
      }),
    );

    act(() => {
      result.current.handleOpenDuplicateModal(mockItem);
    });
    expect(result.current.selectedDuplicateItem?.parsedMerchant).toBe('Cafe');

    items = [{ ...mockItem, parsedMerchant: 'Cafe Updated' }];
    rerender({});
    expect(result.current.selectedDuplicateItem?.parsedMerchant).toBe('Cafe Updated');
  });

  it('clears the selected modal item when it leaves the live list', () => {
    let items: TransactionInboxItem[] = [mockItem];
    const { result, rerender } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items,
        handleImport: mockHandleImport,
      }),
    );

    act(() => {
      result.current.handleOpenDuplicateModal(mockItem);
    });
    expect(result.current.selectedDuplicateItem).toEqual(mockItem);

    items = [];
    rerender({});
    expect(result.current.selectedDuplicateItem).toBeNull();
  });

  it('invalidates modal selection on workplace swap', () => {
    const { result, rerender } = renderHook(
      ({ workplaceId }: { workplaceId: WorkplaceId }) =>
        useTransactionInboxModals({
          workplaceId,
          items: [mockItem],
          handleImport: mockHandleImport,
        }),
      { initialProps: { workplaceId: mockWorkplaceId } },
    );

    act(() => {
      result.current.handleOpenDuplicateModal(mockItem);
    });
    expect(result.current.selectedDuplicateItem).toEqual(mockItem);

    rerender({ workplaceId: 'wp-2' as WorkplaceId });
    expect(result.current.selectedDuplicateItem).toBeNull();
  });

  it('attaches the SMS to the existing transaction and confirms the attachment', async () => {
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [mockItem],
        handleImport: mockHandleImport,
      }),
    );

    await act(async () => {
      await result.current.handleMergeDuplicate(mockItem);
    });

    expect(smsService.finalizeManualImport).toHaveBeenCalledWith('wp-1', 'inbox-1', 'j-dup-1');
    expect(toast.success).toHaveBeenCalledWith('SMS attached to transaction');
  });

  it('triggers split import via handleImport with mode split', () => {
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [mockItem],
        handleImport: mockHandleImport,
      }),
    );

    act(() => {
      result.current.handleSplitImport(mockItem);
    });

    expect(mockHandleImport).toHaveBeenCalledWith(mockItem, { mode: 'split' });
  });

  it('navigates to journal details when viewing duplicate journal candidate', () => {
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [mockItem],
        handleImport: mockHandleImport,
      }),
    );

    act(() => {
      result.current.handleViewJournalFromDuplicate(mockItem);
    });

    expect(AppNavigation.toJournalDetails).toHaveBeenCalledWith('j-dup-1');
  });

  it('opens journal search in attach mode for the inbox item', () => {
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [mockItem],
        handleImport: mockHandleImport,
      }),
    );

    act(() => {
      result.current.handleOpenAttachToJournal(mockItem);
    });

    expect(AppNavigation.toJournalSearch).toHaveBeenCalledWith({
      attachInboxId: 'inbox-1',
      attachInboxChannel: 'sms',
    });
  });

  it('confirms detach for a linked inbox item', () => {
    const linkedItem: TransactionInboxItem = {
      ...mockItem,
      processingStatus: 'imported',
      linkedJournal: {
        journalId: 'j-1' as JournalId,
        description: 'Manual Cafe',
        journalDate: 1_786_800_000_000,
        status: 'POSTED',
        totalAmount: 420,
        currencyCode: 'USD',
      },
      duplicateCandidate: undefined,
    };
    const { result } = renderHook(() =>
      useTransactionInboxModals({
        workplaceId: mockWorkplaceId,
        items: [linkedItem],
        handleImport: mockHandleImport,
      }),
    );

    act(() => {
      result.current.handleDetachFromJournal(linkedItem);
    });

    expect(showDetachFromJournalConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        workplaceId: mockWorkplaceId,
        inboxId: 'inbox-1',
        channel: 'sms',
        journalLabel: 'Manual Cafe',
      }),
    );
  });
});
