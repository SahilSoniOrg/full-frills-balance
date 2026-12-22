import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { enrichTransactionInboxRecords } from '@/src/features/settings/hooks/transactionInboxMapping';
import { usePaginatedObservable } from '@/src/hooks/usePaginatedObservable';
import { smsService, type SmsInboxFilterStatus } from '@/src/services/sms-service';
import {
  recognitionRefreshState,
  refreshSmsRecognitionBestEffort,
} from '@/src/services/sms/refreshSmsRecognition';
import { InboxProcessingStatus } from '@/src/types/enums';
import { PlainInboxRecord } from '@/src/types/plainDtos';
import { TransactionInboxItem } from '@/src/types/domainJournal';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

const PAGE_SIZE = 25;

const VALID_FILTERS: readonly SmsInboxFilterStatus[] = [
  'pending',
  'processed',
  'auto_posted',
  'duplicates',
  'failed',
  'dismissed',
];

function parseInboxFilter(value?: string): SmsInboxFilterStatus | undefined {
  return VALID_FILTERS.find(candidate => candidate === value);
}

interface InboxFocusTarget {
  recordId?: string;
  journalId?: string;
}

export function useTransactionInboxData() {
  const { workplaceId, defaultCurrencyCode } = useWorkplace();
  const {
    filter: routeFilterParam,
    focusRecordId,
    linkedJournalId,
  } = useLocalSearchParams<{
    filter?: string;
    focusRecordId?: string;
    linkedJournalId?: string;
  }>();
  const routeFilter = parseInboxFilter(routeFilterParam);
  const routeKey =
    routeFilter || focusRecordId || linkedJournalId
      ? `${routeFilter ?? ''}:${focusRecordId ?? ''}:${linkedJournalId ?? ''}`
      : null;

  const [selectionState, setSelectionState] = useState<{
    workplaceId: typeof workplaceId;
    routeKey: string | null;
    filter: SmsInboxFilterStatus;
    focusTarget: InboxFocusTarget | null;
  }>(() => ({
    workplaceId,
    routeKey,
    filter: routeFilter ?? 'pending',
    focusTarget:
      focusRecordId || linkedJournalId
        ? { recordId: focusRecordId, journalId: linkedJournalId }
        : null,
  }));

  let activeSelection = selectionState;
  if (activeSelection.workplaceId !== workplaceId) {
    activeSelection = {
      workplaceId,
      routeKey,
      filter: routeFilter ?? activeSelection.filter,
      focusTarget: null,
    };
    setSelectionState(activeSelection);
  } else if (routeKey && routeKey !== activeSelection.routeKey) {
    activeSelection = {
      workplaceId,
      routeKey,
      filter: routeFilter ?? activeSelection.filter,
      focusTarget:
        focusRecordId || linkedJournalId
          ? { recordId: focusRecordId, journalId: linkedJournalId }
          : null,
    };
    setSelectionState(activeSelection);
  }

  const { filter, focusTarget } = activeSelection;
  const enrichedScopeRef = useRef<{ workplaceId: string; filter: SmsInboxFilterStatus } | null>(
    null,
  );

  const setFilter = useCallback(
    (nextFilter: SmsInboxFilterStatus) => {
      setSelectionState(current => ({
        ...current,
        workplaceId,
        filter: nextFilter,
        focusTarget: null,
      }));
    },
    [workplaceId],
  );

  const recognition = recognitionRefreshState(workplaceId);
  const subscribeRecognition = useCallback(
    (onChange: () => void) => {
      const subscription = recognition.subscribe(onChange);
      return () => subscription.unsubscribe();
    },
    [recognition],
  );
  const getRecognition = useCallback(() => recognition.value, [recognition]);
  const recognitionState = useSyncExternalStore(
    subscribeRecognition,
    getRecognition,
    getRecognition,
  );

  useEffect(() => {
    if (recognition.value === 'failed') void refreshSmsRecognitionBestEffort(workplaceId);
  }, [recognition, workplaceId]);

  const observe = useCallback(
    (limit: number) => smsService.observeInbox(workplaceId, limit, { status: filter }),
    [filter, workplaceId],
  );

  const enrich = useCallback(
    async (records: PlainInboxRecord[]) => {
      const enriched = await enrichTransactionInboxRecords(workplaceId, records);
      enrichedScopeRef.current = { workplaceId, filter };
      return enriched;
    },
    [filter, workplaceId],
  );

  const { items, isLoading, isLoadingMore, hasMore, loadMore, error, retry } =
    usePaginatedObservable<PlainInboxRecord, TransactionInboxItem>({
      workplaceId,
      pageSize: PAGE_SIZE,
      observe,
      enrich,
    });

  const displayItems = useMemo(
    () =>
      recognitionState === 'ready'
        ? items
        : items.map(item =>
            item.channel === 'sms' && item.processingStatus === InboxProcessingStatus.PENDING
              ? { ...item, recognitionRefreshState: recognitionState }
              : item,
          ),
    [items, recognitionState],
  );

  const { focusedItemIds, focusedIndex } = useMemo(() => {
    const ids = new Set<string>();
    if (!focusTarget) return { focusedItemIds: ids, focusedIndex: -1 };
    let primaryIndex = -1;
    let fallbackIndex = -1;
    displayItems.forEach((item, index) => {
      const matchesRecord = Boolean(focusTarget.recordId && item.id === focusTarget.recordId);
      const matchesJournal = Boolean(
        focusTarget.journalId && item.linkedJournal?.journalId === focusTarget.journalId,
      );
      if (matchesRecord || matchesJournal) {
        ids.add(item.id);
        if (matchesRecord && primaryIndex === -1) primaryIndex = index;
        if (matchesJournal && fallbackIndex === -1) fallbackIndex = index;
      }
    });
    return {
      focusedItemIds: ids,
      focusedIndex: primaryIndex >= 0 ? primaryIndex : fallbackIndex,
    };
  }, [displayItems, focusTarget]);

  const focusKey =
    focusTarget && focusedIndex >= 0
      ? `${workplaceId}:${filter}:${focusTarget.recordId ?? ''}:${focusTarget.journalId ?? ''}`
      : null;

  useEffect(() => {
    if (
      !focusTarget ||
      focusedItemIds.size > 0 ||
      isLoading ||
      isLoadingMore ||
      !hasMore ||
      enrichedScopeRef.current?.workplaceId !== workplaceId ||
      enrichedScopeRef.current?.filter !== filter
    ) {
      return;
    }
    loadMore();
  }, [
    filter,
    focusTarget,
    focusedItemIds.size,
    hasMore,
    isLoading,
    isLoadingMore,
    loadMore,
    workplaceId,
  ]);

  const filterButtons = useMemo(
    () => [
      { key: 'pending' as SmsInboxFilterStatus, label: 'Pending' },
      { key: 'processed' as SmsInboxFilterStatus, label: 'Processed' },
      { key: 'auto_posted' as SmsInboxFilterStatus, label: 'Auto-Posted' },
      { key: 'duplicates' as SmsInboxFilterStatus, label: 'Duplicates' },
      { key: 'failed' as SmsInboxFilterStatus, label: 'Failed' },
      { key: 'dismissed' as SmsInboxFilterStatus, label: 'Dismissed' },
    ],
    [],
  );

  return {
    workplaceId,
    defaultCurrencyCode,
    filter,
    setFilter,
    items: displayItems,
    isLoading,
    isLoadingMore,
    error,
    retry,
    hasMore,
    handleLoadMore: loadMore,
    filterButtons,
    pageSize: PAGE_SIZE,
    focusedItemIds,
    focusedIndex,
    focusKey,
  };
}
