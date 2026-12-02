import {
  type JournalDatePickerBundle,
  type JournalListBundle,
  type JournalPeriodBarBundle,
  type JournalSelectionBundle,
} from '@/src/features/journal/components/JournalListView';
import type { JournalListModalsProps } from '@/src/features/journal/components/JournalListModals';
import { attachSelectionActions } from '@/src/components/shared/buildSelectionChrome';
import { AppConfig, getCopyCatalog } from '@/src/constants';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useDateRangeFilter } from '@/src/hooks/useDateRangeFilter';
import { EnrichedJournal } from '@/src/types/domainReadModels';
import { WorkplaceId } from '@/src/types/ids';
import { DateRange, PeriodFilter } from '@/src/domain/calendar/dateRanges';
import { getPerfNow } from '@/src/utils/dateFormatting';
import { logger } from '@/src/services/observability/logger';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useJournalEntryList } from '../list/hooks/useJournalEntryList';
import { useJournalsBulkOperations } from '@/src/features/journal/hooks/useJournalsBulkOperations';

export type JournalListEmptyState = {
  title: string;
  subtitle: string;
};

export type UseJournalListParams = {
  enabled?: boolean;
  pageSize?: number;
  emptyState: JournalListEmptyState;
  loadingMoreText?: string;
  initialDateRange?: DateRange | null;
  defaultToCurrentMonth?: boolean;
  initialItems?: EnrichedJournal[] | (() => EnrichedJournal[]);
};

export type JournalListModel = {
  list: Omit<JournalListBundle, 'listHeader' | 'listContentStyle'>;
  datePicker: JournalDatePickerBundle;
  selection: JournalSelectionBundle;
  periodBar: JournalPeriodBarBundle;
  modals: JournalListModalsProps;
};

/**
 * Journal list tab module: date range + render bundles over the shared pipeline.
 */
export function useJournalList(
  {
    pageSize = AppConfig.defaults.journalPageSize,
    enabled = true,
    emptyState,
    loadingMoreText,
    initialDateRange,
    defaultToCurrentMonth = true,
    initialItems,
  }: UseJournalListParams,
  workplaceId: WorkplaceId,
): JournalListModel {
  const { copyTone } = useCopyTone();
  const mountTimeRef = useRef<number | null>(null);
  if (mountTimeRef.current === null) mountTimeRef.current = getPerfNow();

  const {
    dateRange,
    periodFilter,
    isPickerVisible: isDatePickerVisible,
    showPicker: showDatePicker,
    hidePicker: hideDatePicker,
    setFilter,
    navigatePrevious,
    navigateNext,
  } = useDateRangeFilter({ defaultToCurrentMonth, initialDateRange });

  const core = useJournalEntryList({
    workplaceId,
    enabled,
    pageSize,
    dateRange: dateRange || undefined,
    initialItems,
    shareTitle: 'Transactions Report',
    paginationPolicy: 'default',
  });

  useEffect(() => {
    if (!core.isLoading && core.journals.length > 0) {
      const duration = Math.round(performance.now() - (mountTimeRef.current ?? 0));
      logger.info(`[JournalList] Data Loaded (Count: ${core.journals.length}) in ${duration}ms`);
      logger.metric('JournalList.LoadTime', duration);
    }
  }, [core.isLoading, core.journals.length]);

  const onDateSelect = useCallback(
    (range: DateRange | null, filter: PeriodFilter) => {
      setFilter(range, filter);
      hideDatePicker();
    },
    [hideDatePicker, setFilter],
  );

  const bulkOperations = useJournalsBulkOperations({
    workplaceId,
    journals: core.journals,
    selection: core,
    onShareSelected: core.onShareSelected,
  });

  const periodLabel = dateRange?.label;
  const list = useMemo(
    (): JournalListModel['list'] => ({
      csvExport: core.csvExport,
      items: core.items,
      isLoading: core.isLoading,
      isLoadingMore: core.isLoadingMore,
      error: core.error,
      retry: core.retry,
      loadingMoreText: loadingMoreText ?? getCopyCatalog(copyTone).ui.common.loading,
      emptyTitle: emptyState.title,
      emptySubtitle: periodLabel
        ? getCopyCatalog(copyTone).ui.journal.emptyInPeriod(periodLabel)
        : emptyState.subtitle,
      onEndReached: core.onEndReached,
    }),
    [
      core.csvExport,
      core.items,
      core.isLoading,
      core.isLoadingMore,
      core.error,
      core.retry,
      core.onEndReached,
      loadingMoreText,
      emptyState.title,
      emptyState.subtitle,
      periodLabel,
      copyTone,
    ],
  );

  const datePicker = useMemo(
    (): JournalDatePickerBundle => ({
      visible: isDatePickerVisible,
      onClose: hideDatePicker,
      currentFilter: periodFilter,
      onSelect: onDateSelect,
    }),
    [isDatePickerVisible, hideDatePicker, periodFilter, onDateSelect],
  );

  const modals = useMemo(
    (): JournalListModalsProps => ({
      activeModal: bulkOperations.activeModal,
      workplaceId,
      onCloseModal: bulkOperations.closeModal,
      onBulkRenameSave: bulkOperations.handleBulkRenameSave,
      onMergeConfirm: bulkOperations.handleMergeConfirm,
      onBulkChangeAccountSelect: bulkOperations.handleBulkChangeAccountSelect,
    }),
    [bulkOperations, workplaceId],
  );

  const selection = useMemo(
    (): JournalSelectionBundle => ({
      selectedIds: core.selectedIds,
      isSelectionModeActive: core.isSelectionModeActive,
      onLongPressItem: core.onLongPressItem,
      chrome: attachSelectionActions(core.selectionChrome, bulkOperations.actions),
    }),
    [
      core.selectedIds,
      core.isSelectionModeActive,
      core.onLongPressItem,
      core.selectionChrome,
      bulkOperations.actions,
    ],
  );

  const periodBar = useMemo(
    (): JournalPeriodBarBundle => ({
      range: dateRange,
      onPress: showDatePicker,
      onPrevious: navigatePrevious,
      onNext: navigateNext,
    }),
    [dateRange, showDatePicker, navigatePrevious, navigateNext],
  );

  return {
    list,
    datePicker,
    selection,
    periodBar,
    modals,
  };
}
