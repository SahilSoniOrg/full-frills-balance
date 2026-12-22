import { useAccounts } from '@/src/components/account-selection';
import { useTransactionInboxImport } from '@/src/features/settings/hooks/useTransactionInboxImport';
import {
  TransactionInboxModals,
  useTransactionInboxModals,
} from '@/src/features/settings/hooks/useTransactionInboxModals';
import { useInboxDeepLink } from '@/src/features/settings/hooks/useInboxDeepLink';
import { useInboxScanActions } from '@/src/features/settings/hooks/useInboxScanActions';
import { useTransactionInboxData } from '@/src/features/settings/hooks/useTransactionInboxData';
import { analytics } from '@/src/services/analytics';
import { smsService, type SmsInboxFilterStatus } from '@/src/services/sms-service';
import { InboxParseStatus, InboxProcessingStatus } from '@/src/types/enums';
import { TransactionInboxItem } from '@/src/types/domainJournal';
import { WorkplaceId } from '@/src/types/ids';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { showErrorAlert } from '@/src/services/feedback/alerts';
import { transactionCaptureStrings } from '@/src/constants/copy/domains/transactionCaptureStrings';
import { useCallback } from 'react';

export interface TransactionInboxViewModel extends TransactionInboxModals {
  workplaceId: WorkplaceId;
  filter: SmsInboxFilterStatus;
  setFilter: (filter: SmsInboxFilterStatus) => void;
  items: TransactionInboxItem[];
  isLoading: boolean;
  isLoadingMore: boolean;
  error: Error | null;
  retry: () => void;
  hasMore: boolean;
  hasOlderMessages: boolean;
  handleLoadMore: () => void;
  isRefreshing: boolean;
  isScanningOlder: boolean;
  handleRefresh: () => Promise<void>;
  handleLoadOlder: () => Promise<void>;
  handleDismiss: (item: TransactionInboxItem) => Promise<void>;
  handleUndismiss: (item: TransactionInboxItem) => Promise<void>;
  handleImport: (item: TransactionInboxItem) => void;
  handleOpenJournal: (item: TransactionInboxItem) => void;
  handleRepairOldUpiMerchants: () => void;
  isRepairingOldUpiMerchants: boolean;
  showOldUpiMerchantRepair: boolean;
  filterButtons: { key: SmsInboxFilterStatus; label: string }[];
  defaultCurrencyCode: string;
  focusedItemIds: ReadonlySet<string>;
  focusedIndex: number;
  focusKey: string | null;
}

export function useTransactionInboxViewModel(): TransactionInboxViewModel {
  const data = useTransactionInboxData();
  const { accounts } = useAccounts(data.workplaceId);
  const handleImport = useTransactionInboxImport({
    accounts,
    workplaceId: data.workplaceId,
  });
  const scan = useInboxScanActions({
    workplaceId: data.workplaceId,
    pageSize: data.pageSize,
    retry: data.retry,
    loadMore: data.handleLoadMore,
  });

  const modals = useTransactionInboxModals({
    workplaceId: data.workplaceId,
    items: data.items,
    handleImport,
  });

  const handleDismiss = useCallback(
    async (item: TransactionInboxItem) => {
      analytics.trackFeatureUsage('sms', 'inbox_dismiss', {
        channel: item.channel,
        direction: item.direction,
      });
      try {
        await smsService.markInboxRecordStatus(
          data.workplaceId,
          item.id,
          InboxProcessingStatus.DISMISSED,
        );
      } catch (error) {
        showErrorAlert(error, transactionCaptureStrings.inboxActionErrorTitle, true);
      }
    },
    [data.workplaceId],
  );

  const handleUndismiss = useCallback(
    async (item: TransactionInboxItem) => {
      try {
        const restoreStatus =
          item.parseStatus === InboxParseStatus.PARSE_FAILED
            ? InboxProcessingStatus.PARSE_FAILED
            : item.duplicateCandidate
              ? InboxProcessingStatus.DUPLICATE_FLAGGED
              : InboxProcessingStatus.PENDING;
        await smsService.markInboxRecordStatus(data.workplaceId, item.id, restoreStatus);
      } catch (error) {
        showErrorAlert(error, transactionCaptureStrings.inboxActionErrorTitle, true);
      }
    },
    [data.workplaceId],
  );

  const handleOpenJournal = useCallback((item: TransactionInboxItem) => {
    if (!item.linkedJournal) return;
    analytics.trackFeatureUsage('sms', 'inbox_accept', {
      channel: item.channel,
    });
    AppNavigation.toJournalDetails(item.linkedJournal.journalId);
  }, []);

  useInboxDeepLink({
    workplaceId: data.workplaceId,
    handleImport,
    handleOpenJournal,
  });

  return {
    workplaceId: data.workplaceId,
    filter: data.filter,
    setFilter: data.setFilter,
    items: data.items,
    isLoading: data.isLoading,
    isLoadingMore: data.isLoadingMore,
    error: data.error,
    retry: data.retry,
    hasMore: data.hasMore,
    hasOlderMessages: scan.hasOlderMessages,
    handleLoadMore: data.handleLoadMore,
    isRefreshing: scan.isRefreshing,
    isScanningOlder: scan.isScanningOlder,
    handleRefresh: scan.handleRefresh,
    handleLoadOlder: scan.handleLoadOlder,
    handleDismiss,
    handleUndismiss,
    handleImport,
    handleOpenJournal,
    handleRepairOldUpiMerchants: scan.handleRepairOldUpiMerchants,
    isRepairingOldUpiMerchants: scan.isRepairingOldUpiMerchants,
    showOldUpiMerchantRepair: scan.showOldUpiMerchantRepair,
    filterButtons: data.filterButtons,
    defaultCurrencyCode: data.defaultCurrencyCode,
    focusedItemIds: data.focusedItemIds,
    focusedIndex: data.focusedIndex,
    focusKey: data.focusKey,
    ...modals,
  };
}
