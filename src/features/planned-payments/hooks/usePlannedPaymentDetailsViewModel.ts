import type { SelectionAction } from '@/src/components/shared/SelectionActionBar';
import { buildListSelectionChrome } from '@/src/components/shared/buildSelectionChrome';
import type { SelectionOverlayProps } from '@/src/components/shared/SelectionOverlay';
import { getCopyCatalog } from '@/src/constants';
import type { ProvisionalPlannedPaymentCandidate } from '@/src/services/planned-payment/provisionalPlannedPaymentCandidates';
import { Theme } from '@/src/constants/design-tokens';
import { useEffectivePrivacyMode } from '@/src/contexts/PrivacyScope';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import type { AccountFields, PlainJournal } from '@/src/types/plainDtos';
import {
  buildPlannedPaymentDetailsActions,
  resolvePlannedPaymentActionTarget,
} from '@/src/features/planned-payments/hooks/plannedPaymentDetailsActions';
import { useAccount } from '@/src/hooks/useAccounts';
import {
  useJournals,
  useJournalsBulkOperations,
  type JournalListModalsProps,
} from '@/src/features/journal';
import {
  formatPlannedPaymentInterval,
  selectedPlannedPaymentTotal,
} from '@/src/features/planned-payments/hooks/plannedPaymentDetailsPresentation';
import { recordPlannedOccurrenceWithFxReview } from '@/src/services/planned-payment/recordPlannedOccurrenceWithFxReview';
import { usePlannedPaymentRecord } from '@/src/features/planned-payments/hooks/usePlannedPaymentRecord';
import { pruneSelectedIds } from '@/src/hooks/selectionState';
import { useSelection } from '@/src/hooks/useSelection';
import { useShareable } from '@/src/hooks/useShareable';
import { useJournalCsvExport, type ShareableCsvControl } from '@/src/hooks/useJournalCsvExport';
import { useTheme } from '@/src/hooks/use-theme';
import {
  createSelectedJournalShareable,
  type ShareableJournalEntry,
} from '@/src/services/sharing/JournalShareProvider';
import { deletePlannedPayment } from '@/src/services/planned-payment/plannedPaymentCommands';
import { togglePlannedPaymentStatus } from '@/src/services/planned-payment/plannedPaymentLifecycle';
import { findPlanAttachCandidateForOccurrence } from '@/src/services/planned-payment/plannedOccurrenceSettlement';
import { skipPlannedPaymentOccurrence } from '@/src/services/planned-payment/plannedPaymentOrchestration';
import { linkCaptureJournalToPlannedOccurrence } from '@/src/services/planned-payment/plannedPaymentPlanAttach';
import { analytics } from '@/src/services/analytics';
import { EnrichedJournal } from '@/src/types/domainReadModels';
import { JournalStatus, PlannedPaymentStatus } from '@/src/types/enums';
import { AccountId, JournalId, PlannedPaymentId } from '@/src/types/ids';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { logger } from '@/src/services/observability/logger';
import { toast } from '@/src/services/feedback/alerts';
import { formatDate } from '@/src/utils/dateFormatting';
import { useCalendarDay } from '@/src/hooks/useCalendarDay';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import {
  getNextPlannedPaymentOccurrences,
  plannedPaymentDetailService,
  summarizePlannedPaymentActivity,
  type PlannedPaymentActivitySummary,
  type PlannedPaymentNextOccurrence,
} from '@/src/services/planned-payment/plannedPaymentDetailService';
import { observeAuditTrail } from '@/src/services/audit-service';
import type { MoneyAmount } from '@/src/types/domainReadModels';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { of } from 'rxjs';
import { useObservable } from '@/src/hooks/useObservable';
import {
  countRemainingPlannedOccurrences,
  findFirstRecordedDate,
  findPausedAtFromAudit,
} from './plannedPaymentDetailsViewModelData';

type PendingAction = 'record' | 'skip' | 'toggle' | 'delete';

const HISTORY_STATUSES = [
  JournalStatus.POSTED,
  JournalStatus.REVERSED,
  JournalStatus.PLANNED,
  JournalStatus.SKIPPED,
  JournalStatus.PAUSED,
];

const ACTION_ERRORS: Record<PendingAction, string> = {
  record: 'Could not record this occurrence. Try again.',
  skip: 'Could not skip this occurrence. Try again.',
  toggle: 'Could not update the schedule. Try again.',
  delete: 'Could not delete this schedule. Try again.',
};

function samePlanCandidate(
  a: ProvisionalPlannedPaymentCandidate | undefined,
  b: ProvisionalPlannedPaymentCandidate | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.plannedPaymentId === b.plannedPaymentId &&
    a.journalId === b.journalId &&
    a.plannedOccurrenceJournalId === b.plannedOccurrenceJournalId &&
    a.occurrenceDate === b.occurrenceDate &&
    a.amount === b.amount &&
    a.currencyCode === b.currencyCode &&
    a.softMatch === b.softMatch &&
    a.softMatchReasons?.[0] === b.softMatchReasons?.[0]
  );
}

export interface PlannedPaymentDetailsViewModel {
  csvExport?: ShareableCsvControl;
  theme: Theme;
  isLoading: boolean;
  isMissing: boolean;
  isPreview?: boolean;
  onBack: () => void;

  amount?: number | null;
  currencyCode?: string;
  nameText?: string;
  status?: PlannedPaymentStatus;

  intervalLabel?: string;
  nextOccurrenceText?: string;
  isAutoPost?: boolean;
  description?: string;
  startDateText?: string;
  endDateText?: string;
  occurrenceAmount?: MoneyAmount;
  outstandingJournalId?: JournalId;
  nextOccurrences?: PlannedPaymentNextOccurrence[];
  nextOccurrenceDate?: number;
  showcasedOccurrenceDate?: number;
  remainingOccurrenceCount?: number;
  endTimestamp?: number;
  pausedSinceDate?: number;
  firstRecordedDate?: number;
  activitySummary?: PlannedPaymentActivitySummary;
  isLoadingActivity?: boolean;
  isLoadingHistory?: boolean;
  activityError?: string;
  onRetryActivity?: () => void;
  pendingAction?: 'record' | 'skip' | 'toggle' | 'delete' | null;
  actionError?: string | null;

  fromAccount?: AccountFields | null;
  toAccount?: AccountFields | null;

  history?: EnrichedJournal[];
  reversalJournalIds?: Set<JournalId>;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;

  headerActions?: {
    onEdit: () => void;
    onDelete: () => void;
  };
  onPost?: () => void;
  onSkip?: () => void;
  /** Provisional candidate (if any) for the "link instead?" prompt. */
  planCandidate?: ProvisionalPlannedPaymentCandidate;
  /** Attach the capture journal instead of posting the PLANNED occurrence. */
  onLinkInstead?: () => void;
  onToggleStatus?: () => void;
  onOpenJournal: (journalId: JournalId) => void;
  onOpenAccount: (accountId: AccountId) => void;

  selectedIds: Set<JournalId>;
  isSelectionModeActive: boolean;
  onLongPressItem: (id: JournalId) => void;
  toggleSelection: (id: JournalId) => void;
  selectAll: () => void;
  clearItems: () => void;
  exitSelectionMode: () => void;
  onShareSelected: () => void;
  actions?: SelectionAction[];
  selectionChrome?: SelectionOverlayProps;
  modals?: JournalListModalsProps;
}

function getStringParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : value?.[0];
}

function getFiniteNumberParam(value: string | string[] | undefined): number | undefined {
  const parsed = Number(getStringParam(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function usePlannedPaymentDetailsViewModel(id: string): PlannedPaymentDetailsViewModel {
  const { copyTone } = useCopyTone();
  const { theme } = useTheme();
  const { workplaceId } = useWorkplace();
  const isPrivacyMode = useEffectivePrivacyMode();
  const today = useCalendarDay();
  const params = useLocalSearchParams();
  const { data: statusAudit } = useObservable(
    () => (id ? observeAuditTrail('planned_payment', id, workplaceId, 500) : of([])),
    [id, workplaceId],
    [],
    { keepPreviousData: false },
  );

  const pDesc = getStringParam(params.pDesc);
  const pAmount = getStringParam(params.pAmount);
  const pCurrency = getStringParam(params.pCurrency);
  const pDate = getFiniteNumberParam(params.pDate);

  const { item, isLoading: isItemLoading } = usePlannedPaymentRecord(workplaceId, id);
  const {
    data: activity,
    isLoading: isLoadingActivity,
    error: activityError,
    retry: retryActivity,
  } = useObservable<PlainJournal[] | null>(
    () =>
      id
        ? plannedPaymentDetailService.observeActivity(workplaceId, id as PlannedPaymentId)
        : of(null),
    [id, workplaceId],
    null,
    { keepPreviousData: false },
  );
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const actionLock = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [planCandidateState, setPlanCandidateState] = useState<{
    key: string;
    candidate?: ProvisionalPlannedPaymentCandidate;
  } | null>(null);
  const planAttachTarget = item ? resolvePlannedPaymentActionTarget(item) : null;
  const planAttachOccurrenceDate = planAttachTarget?.occurrenceDate;
  const planAttachKey =
    item && planAttachOccurrenceDate !== undefined
      ? `${workplaceId}:${item.id}:${planAttachOccurrenceDate}`
      : null;
  const planCandidate =
    planAttachKey && planCandidateState?.key === planAttachKey
      ? planCandidateState.candidate
      : undefined;
  const itemId = item?.id;
  const updatePlanCandidate = useCallback(
    (key: string, nextCandidate: ProvisionalPlannedPaymentCandidate | undefined) => {
      setPlanCandidateState(prev => {
        if (prev?.key === key && samePlanCandidate(prev.candidate, nextCandidate)) {
          return prev;
        }
        return { key, candidate: nextCandidate };
      });
    },
    [],
  );
  const runAction = useCallback(
    async (
      action: PendingAction,
      operation: () => Promise<void | boolean | false>,
      successMessage?: string,
    ) => {
      if (actionLock.current) return;
      actionLock.current = true;
      setPendingAction(action);
      setActionError(null);
      try {
        const completed = await operation();
        if (completed !== false && successMessage) toast.success(successMessage);
      } catch {
        setActionError(ACTION_ERRORS[action]);
      } finally {
        actionLock.current = false;
        setPendingAction(null);
      }
    },
    [],
  );
  const {
    journals: history,
    isLoading: isHistoryLoading,
    isLoadingMore,
    hasMore,
    loadMore,
  } = useJournals(workplaceId, 20, undefined, undefined, HISTORY_STATUSES, id);
  const csvQuery = useMemo(
    () => ({
      workplaceId,
      title: `History for ${item?.name || 'Scheduled Bill'}`,
      dateRange: { plannedPaymentId: id },
      status: HISTORY_STATUSES,
    }),
    [workplaceId, item?.name, id],
  );
  const csvExport = useJournalCsvExport(csvQuery, {
    disabled: !id || !item || isHistoryLoading || history.length === 0,
  });
  const handleEdit = useCallback(() => {
    if (id) {
      AppNavigation.toPlannedPaymentForm(
        id,
        item
          ? {
              description: item.name,
              amount: item.amount,
              currency: item.currencyCode,
            }
          : undefined,
      );
    }
  }, [id, item]);
  const handleToggleStatus = useCallback(async () => {
    if (!item) return;
    await runAction('toggle', async () => {
      const newStatus = await togglePlannedPaymentStatus(workplaceId, item.id);
      analytics.trackFeatureUsage('planned_payment', 'toggle_status', {
        payment_id: item.id,
        new_status: newStatus,
        previous_status: item.status,
      });
    });
  }, [item, workplaceId, runAction]);
  const handleDelete = useCallback(async () => {
    if (!item) return;
    await runAction('delete', async () => {
      await deletePlannedPayment(workplaceId, item.id);
      analytics.trackFeatureUsage('planned_payment', 'delete', {
        payment_id: item.id,
        payment_name: item.name,
        amount: item.amount,
      });
      AppNavigation.back();
    });
  }, [item, workplaceId, runAction]);
  useEffect(() => {
    if (!itemId || planAttachOccurrenceDate === undefined || !planAttachKey || isLoadingActivity) {
      return;
    }
    let cancelled = false;
    void findPlanAttachCandidateForOccurrence(workplaceId, itemId, planAttachOccurrenceDate)
      .then(candidate => {
        if (cancelled) return;
        if (!candidate) {
          updatePlanCandidate(planAttachKey, undefined);
          return;
        }
        updatePlanCandidate(planAttachKey, {
          id: candidate.captureJournalId,
          plannedPaymentId: itemId,
          journalId: candidate.captureJournalId,
          plannedOccurrenceJournalId: candidate.plannedJournalId,
          kind: 'posted',
          isPlanLinked: false,
          isPosted: true,
          occurrenceDate: candidate.occurrenceDay,
          amount: candidate.amount,
          currencyCode: candidate.currencyCode,
          softMatch: candidate.matchKind !== 'strict',
          softMatchReasons: candidate.matchKind === 'strict' ? undefined : [candidate.matchKind],
        });
      })
      .catch(error => {
        if (cancelled) return;
        logger.warn('[usePlannedPaymentDetailsViewModel] Failed to find plan attach candidate', {
          error,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [
    activity,
    isLoadingActivity,
    itemId,
    planAttachKey,
    planAttachOccurrenceDate,
    updatePlanCandidate,
    workplaceId,
  ]);

  const handlePostNow = useCallback(async () => {
    if (!item) return;
    const target = resolvePlannedPaymentActionTarget(item);
    if (!target) return;
    await runAction(
      'record',
      async () => {
        const completed = await recordPlannedOccurrenceWithFxReview(
          workplaceId,
          item.id,
          target.occurrenceDate,
          target.journalId,
          // Prompt already offered "link instead?"; Post means mint/post anyway.
          { confirmPostDespiteCandidate: !!planCandidate },
        );
        if (!completed) return false;
        if (completed.status === 'attach_candidate') {
          if (planAttachKey) {
            updatePlanCandidate(planAttachKey, {
              id: completed.candidate.captureJournalId,
              plannedPaymentId: item.id,
              journalId: completed.candidate.captureJournalId,
              plannedOccurrenceJournalId: completed.candidate.plannedJournalId,
              kind: 'posted',
              isPlanLinked: false,
              isPosted: true,
              occurrenceDate: completed.candidate.occurrenceDay,
              amount: completed.candidate.amount,
              currencyCode: completed.candidate.currencyCode,
              softMatch: completed.candidate.matchKind !== 'strict',
            });
          }
          return false;
        }
        if (planAttachKey) updatePlanCandidate(planAttachKey, undefined);
        analytics.trackFeatureUsage('planned_payment', 'post_now', {
          payment_id: item.id,
          amount: item.amount,
          currency: item.currencyCode,
          next_occurrence: target.occurrenceDate,
        });
      },
      'Occurrence recorded',
    );
  }, [item, workplaceId, runAction, planCandidate, planAttachKey, updatePlanCandidate]);

  const handleLinkInstead = useCallback(async () => {
    if (!item || !planCandidate?.journalId) return;
    const target = resolvePlannedPaymentActionTarget(item);
    if (!target) return;
    await runAction(
      'record',
      async () => {
        await linkCaptureJournalToPlannedOccurrence(workplaceId, {
          captureJournalId: planCandidate.journalId as JournalId,
          plannedPaymentId: item.id,
          plannedJournalId:
            (planCandidate.plannedOccurrenceJournalId as JournalId | undefined) ?? target.journalId,
          occurrenceDay: target.occurrenceDate,
        });
        if (planAttachKey) updatePlanCandidate(planAttachKey, undefined);
        analytics.trackFeatureUsage('planned_payment', 'link_instead', {
          payment_id: item.id,
          capture_journal_id: planCandidate.journalId,
        });
      },
      'Linked to existing transaction',
    );
  }, [item, planCandidate, planAttachKey, updatePlanCandidate, workplaceId, runAction]);

  const handleSkip = useCallback(async () => {
    if (!item) return;
    const target = resolvePlannedPaymentActionTarget(item);
    if (!target) return;
    await runAction(
      'skip',
      async () => {
        await skipPlannedPaymentOccurrence(workplaceId, item.id, target.occurrenceDate);
        analytics.trackFeatureUsage('planned_payment', 'skip', {
          payment_id: item.id,
          amount: item.amount,
          next_occurrence: target.occurrenceDate,
        });
      },
      'Occurrence skipped',
    );
  }, [item, workplaceId, runAction]);
  const isLoading = isItemLoading;
  const isLoadingHistory = isHistoryLoading;

  const { account: fromAccount } = useAccount(item?.fromAccountId || null, workplaceId);
  const { account: toAccount } = useAccount(item?.toAccountId || null, workplaceId);

  const isMissing = !isLoading && !item;

  // Build a preview-based skeleton if DB record is still loading
  const isLoadingVisible = isLoading && !pDesc;

  const selectionControl = useSelection<JournalId>(workplaceId);
  const {
    selectedIds,
    isSelectionModeActive,
    toggleSelection,
    onLongPressItem,
    clearItems,
    exitSelectionMode,
    setSelectedIds,
  } = selectionControl;

  useEffect(() => {
    if (isMissing && isSelectionModeActive) exitSelectionMode();
  }, [exitSelectionMode, isMissing, isSelectionModeActive]);

  useEffect(() => {
    if (selectedIds.size === 0 || isHistoryLoading) return;
    const pruned = pruneSelectedIds(
      selectedIds,
      history.map(journal => journal.id),
    );
    if (pruned === selectedIds) return;
    if (pruned.size === 0) exitSelectionMode();
    else setSelectedIds(pruned);
  }, [history, selectedIds, setSelectedIds, exitSelectionMode, isHistoryLoading]);

  const selectAll = useCallback(() => {
    if (!history) return;
    selectionControl.selectAll(history.map(j => j.id));
  }, [history, selectionControl]);

  const selectedEntries = useMemo<ShareableJournalEntry[]>(
    () =>
      history
        .filter(j => selectedIds.has(j.id))
        .map(j => ({
          id: j.id,
          date: j.journalDate,
          description: j.description || j.semanticLabel || 'Entry',
          amount: j.totalAmount,
          currencyCode: j.currencyCode,
          displayType: j.displayType,
        })),
    [history, selectedIds],
  );
  const selectedSource = useMemo(
    () =>
      selectedEntries.length
        ? createSelectedJournalShareable(
            selectedEntries,
            {
              title: `Entries for ${item?.name || 'Scheduled Bill'}`,
              includeTime: true,
              sort: 'desc',
              showEmojis: true,
            },
            workplaceId,
          )
        : null,
    [selectedEntries, item?.name, workplaceId],
  );
  const selectedShare = useShareable(selectedSource);
  const onShareSelected = useCallback(async () => {
    if (selectedEntries.length === 0) return;
    await selectedShare.share();
  }, [selectedEntries.length, selectedShare]);

  const bulkOperations = useJournalsBulkOperations({
    workplaceId,
    journals: history ?? [],
    selection: selectionControl,
    onShareSelected,
  });

  const selectableHistoryIds = useMemo(() => history.map(journal => journal.id), [history]);
  const reversalJournalIds = useMemo(
    () =>
      activity
        ? new Set(
            activity.filter(journal => !!journal.originalJournalId).map(journal => journal.id),
          )
        : undefined,
    [activity],
  );
  const selectionChrome = useMemo(() => {
    if (!isSelectionModeActive) return undefined;
    const selectionCopy = getCopyCatalog(copyTone).ui.selection;
    const selectedTotal = selectedPlannedPaymentTotal(
      history,
      selectedIds,
      item?.currencyCode,
      reversalJournalIds,
    );
    return buildListSelectionChrome({
      selectedIds,
      selectableIds: selectableHistoryIds,
      amountSummary: {
        label: selectionCopy.paymentAmounts,
        ...selectedTotal,
      },
      itemTypeLabel: selectionCopy.itemTypes.payment,
      selectAll,
      clearItems,
      exitSelectionMode,
      actions: bulkOperations.actions,
    });
  }, [
    isSelectionModeActive,
    history,
    selectedIds,
    item?.currencyCode,
    reversalJournalIds,
    selectableHistoryIds,
    selectAll,
    clearItems,
    exitSelectionMode,
    bulkOperations.actions,
    copyTone,
  ]); // selectionChrome

  const onOpenJournal = useCallback((journalId: JournalId) => {
    AppNavigation.toJournalDetails(journalId);
  }, []);
  const onOpenAccount = useCallback((accountId: AccountId) => {
    AppNavigation.toAccountDetails(accountId);
  }, []);

  const selectionProps = useMemo(
    () => ({
      csvExport,
      selectedIds,
      isSelectionModeActive,
      onLongPressItem,
      toggleSelection,
      selectAll,
      clearItems,
      exitSelectionMode,
      onShareSelected,
      actions: bulkOperations.actions,
      selectionChrome,
      modals: bulkOperations.modals,
      onOpenJournal,
      onOpenAccount,
    }),
    [
      csvExport,
      selectedIds,
      isSelectionModeActive,
      onLongPressItem,
      toggleSelection,
      selectAll,
      clearItems,
      exitSelectionMode,
      onShareSelected,
      bulkOperations.actions,
      selectionChrome,
      bulkOperations.modals,
      onOpenJournal,
      onOpenAccount,
    ],
  );

  return useMemo(() => {
    if (!item) {
      // Show preview skeleton while loading
      if (pDesc && isLoading) {
        const previewAmount = pAmount ? parseFloat(pAmount) : null;
        return {
          theme,
          isLoading: isLoadingVisible,
          isMissing: false,
          isPreview: true,
          onBack: () => AppNavigation.back(),
          amount: previewAmount !== null && Number.isFinite(previewAmount) ? previewAmount : null,
          currencyCode: pCurrency,
          nameText: pDesc,
          nextOccurrenceText: pDate ? formatDate(pDate) : '...',
          isAutoPost: false,
          fromAccount: null,
          toAccount: null,
          history: [],
          ...selectionProps,
        };
      }
      return {
        theme,
        isLoading,
        isMissing: true,
        onBack: () => AppNavigation.back(),
        ...selectionProps,
      };
    }

    const copy = getCopyCatalog(copyTone).ui;
    const intervalLabel = formatPlannedPaymentInterval(item);
    const outstanding = item.outstandingJournalId
      ? activity?.find(
          journal => journal.id === item.outstandingJournalId && journal.status === 'PLANNED',
        )
      : undefined;
    const occurrenceAmount = item.outstandingJournalId
      ? outstanding
        ? { amount: outstanding.totalAmount, currencyCode: outstanding.currencyCode }
        : undefined
      : { amount: item.amount, currencyCode: item.currencyCode };

    const { headerActions, onPost, onSkip } = buildPlannedPaymentDetailsActions(
      item,
      // Handlers read actionLock only when pressed, never during render.
      // eslint-disable-next-line react-hooks/refs
      {
        handleEdit,
        handleDelete,
        handlePostNow,
        handleSkip,
      },
      {
        isPrivacyMode,
        occurrence: occurrenceAmount,
        isBusy: !!pendingAction,
        isTargetUnavailable: isLoadingActivity || !!activityError,
      },
    );

    const onToggleStatus =
      item.status === PlannedPaymentStatus.COMPLETED ? undefined : handleToggleStatus;

    return {
      theme,
      isLoading,
      isMissing,
      onBack: () => AppNavigation.back(),

      amount: item.amount,
      currencyCode: item.currencyCode,
      nameText: item.name,
      status: item.status,

      intervalLabel,
      nextOccurrenceText:
        item.nextDueOccurrence === undefined
          ? copy.plannedPayments.noUpcomingOccurrence
          : new Date(item.nextDueOccurrence).toLocaleDateString(),
      isAutoPost: item.isAutoPost,
      description: item.description,
      startDateText: formatDate(item.startDate),
      endDateText:
        item.endDate == null ? copy.plannedDetailRedesign.noEndDate : formatDate(item.endDate),
      occurrenceAmount,
      outstandingJournalId: outstanding?.id,
      activitySummary: activity ? summarizePlannedPaymentActivity(activity, today) : undefined,
      nextOccurrences: activity ? getNextPlannedPaymentOccurrences(item, activity, 5) : undefined,
      nextOccurrenceDate: item.nextDueOccurrence,
      showcasedOccurrenceDate: outstanding?.journalDate ?? item.nextDueOccurrence,
      remainingOccurrenceCount: countRemainingPlannedOccurrences(
        item.nextOccurrence,
        item.endDate,
        item,
      ),
      endTimestamp: item.endDate,
      pausedSinceDate:
        item.status === PlannedPaymentStatus.PAUSED
          ? findPausedAtFromAudit(statusAudit)
          : undefined,
      firstRecordedDate: activity ? findFirstRecordedDate(activity) : undefined,
      reversalJournalIds: activity
        ? new Set(
            activity.filter(journal => !!journal.originalJournalId).map(journal => journal.id),
          )
        : undefined,
      isLoadingActivity,
      isLoadingHistory,
      activityError: activityError
        ? 'Could not load payment activity.'
        : !isLoadingActivity && item.outstandingJournalId && !outstanding
          ? 'The next occurrence is unavailable. Refresh payment activity.'
          : undefined,
      onRetryActivity: retryActivity,
      pendingAction,
      actionError,

      // Account flow
      fromAccount,
      toAccount,

      history,
      hasMore,
      isLoadingMore,
      onLoadMore: loadMore,

      headerActions,
      onPost,
      onSkip,
      planCandidate,
      onLinkInstead: planCandidate ? handleLinkInstead : undefined,
      onToggleStatus,

      ...selectionProps,
    };
  }, [
    item,
    history,
    activity,
    statusAudit,
    isLoadingActivity,
    isLoadingHistory,
    activityError,
    retryActivity,
    pendingAction,
    actionError,
    hasMore,
    isLoadingMore,
    loadMore,
    isLoading,
    theme,
    fromAccount,
    toAccount,
    handleEdit,
    handleDelete,
    handleToggleStatus,
    handlePostNow,
    handleSkip,
    handleLinkInstead,
    planCandidate,
    isMissing,
    pDesc,
    pAmount,
    pCurrency,
    pDate,
    isLoadingVisible,
    isPrivacyMode,
    today,
    selectionProps,
    copyTone,
  ]);
}
