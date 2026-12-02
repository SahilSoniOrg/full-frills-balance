import { getCopyCatalog, type CopyToneId } from '@/src/constants';
import { journalFlowSign } from '@/src/domain/accounting/presentationPolicy';
import { displayTypeFlowSign } from '@/src/services/journal/journalTimelinePresentation';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import {
  evaluateJournalBalance,
  isJournalFullyValued,
  type JournalBalanceEvaluation,
} from '@/src/domain/accounting/journalBalanceEvaluator';
import { useJournal } from '@/src/features/journal/hooks/useJournal';
import { useJournalDetailsActions } from '@/src/features/journal/hooks/useJournalDetailsActions';
import { useJournalLegs } from '@/src/features/journal/hooks/useJournals';
import { useCalendarDay } from '@/src/hooks/useCalendarDay';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { useObservable } from '@/src/hooks/useObservable';
import { currencyReadService } from '@/src/services/currency-read-service';
import { inferSimpleTabTypeFromTwoLegs } from '@/src/services/journal/journalEditorHelpers';
import { ORPHANED_PLANNED_JOURNAL_NOTICE } from '@/src/services/planned-payment/projectablePlannedJournals';
import { plannedPaymentReadService } from '@/src/services/planned-payment/plannedPaymentReadService';
import { peopleReadService } from '@/src/services/people';
import type { DisplayTransaction } from '@/src/types/domainReadModels';
import { JournalStatus, TransactionType } from '@/src/types/enums';
import type { JournalId, PersonId } from '@/src/types/ids';
import type { PlainJournal, PlainPlannedPayment } from '@/src/types/plainDtos';
import { formatDate } from '@/src/utils/dateFormatting';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { of } from 'rxjs';
import {
  buildJournalEntries,
  buildJournalSchedule,
  buildJournalSplitItems,
  buildJournalSummary,
  buildReversalLinks,
  plannedMove,
  type JournalBudgetModel,
  type JournalEntriesPresentation,
  type JournalHistoryModel,
  type JournalPlannedModel,
  type JournalScheduleModel,
  type JournalSourceModel,
  type JournalSummaryModel,
} from '../journalDetailsPresentation';
import {
  useJournalBudgetImpact,
  useJournalHistory,
  useJournalSource,
} from './useJournalDetailsEnrichment';

export interface JournalDetailsPeopleActions {
  splitLabel?: string;
  onSplitWithPeople?: () => void;
  settlePersonName?: string;
  onSettleWithPerson?: () => void;
}

export interface JournalDetailsSections {
  journalId: JournalId;
  summary: JournalSummaryModel;
  note?: string;
  planned?: JournalPlannedModel;
  entries: JournalEntriesPresentation;
  peopleActions?: JournalDetailsPeopleActions;
  balanceEvaluation?: JournalBalanceEvaluation;
  budget: JournalBudgetModel;
  schedule?: JournalScheduleModel;
  source: JournalSourceModel;
  history: JournalHistoryModel;
}

export interface JournalDetailsViewModel {
  isLoading: boolean;
  headerActions: {
    onCopy: () => void;
    onEdit: () => void;
    onDelete: () => void;
  };
  onBack: () => void;
  /** Null once loading finishes means the journal does not exist. */
  details: JournalDetailsSections | null;
}

// Keep the legacy copy reads in one computation keyed by the subscribed tone.
function buildJournalDetailsPresentation({
  journal,
  transactions,
  summaryContext,
  linkedPayment,
  onRevertToScheduled,
  copyTone,
}: {
  journal: PlainJournal;
  transactions: DisplayTransaction[];
  summaryContext: Parameters<typeof buildJournalSummary>[1];
  linkedPayment: PlainPlannedPayment | null;
  onRevertToScheduled: () => void;
  copyTone: CopyToneId;
}) {
  const strings = getCopyCatalog(copyTone).ui.journalDetails;
  const { evaluation, hourCycle } = summaryContext;
  const formatTimestamp = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value)
      ? formatDate(value, { includeTime: true, hourCycle })
      : undefined;

  return {
    summary: buildJournalSummary(journal, summaryContext),
    entries: buildJournalEntries(
      buildJournalSplitItems(transactions, AppNavigation.toAccountDetails, evaluation),
      journal.currencyCode,
      journal.status,
      evaluation,
    ),
    schedule: linkedPayment
      ? buildJournalSchedule(linkedPayment, journal.journalDate, {
          onPress: () => AppNavigation.toPlannedPaymentDetails(linkedPayment.id),
          onRevert:
            journal.status === JournalStatus.POSTED || journal.status === JournalStatus.SKIPPED
              ? onRevertToScheduled
              : undefined,
        })
      : undefined,
    timestamps: [
      { label: strings.created, value: formatTimestamp(journal.createdAt) },
      { label: strings.updated, value: formatTimestamp(journal.updatedAt) },
    ].flatMap(({ label, value }) => (value ? [{ label, value }] : [])),
    links: buildReversalLinks(journal, AppNavigation.toJournalDetails),
  };
}

export function useJournalDetailsViewModel(): JournalDetailsViewModel {
  const { copyTone } = useCopyTone();
  const { journalId } = useLocalSearchParams<{ journalId: JournalId }>();
  const { workplaceId, defaultCurrencyCode } = useWorkplace();
  const { resolvedHourCycle } = useHourCyclePrefs();
  const today = useCalendarDay();

  const { transactions, isLoading: isLoadingTransactions } = useJournalLegs(
    workplaceId,
    journalId,
    true,
  );
  const {
    journal,
    isLoading: isLoadingJournal,
    version,
  } = useJournal(workplaceId, journalId, true);
  const source = useJournalSource(journalId, workplaceId, version, {
    journal,
    defaultCurrencyCode,
    hourCycle: resolvedHourCycle,
  });
  const budget = useJournalBudgetImpact(workplaceId, transactions, journal?.journalDate, today);
  const history = useJournalHistory(journalId, workplaceId, transactions);

  const { data: linkedPlannedPayment, isLoading: isLoadingPlannedPayment } = useObservable(
    () =>
      journal?.plannedPaymentId
        ? plannedPaymentReadService.observeObligationById(workplaceId, journal.plannedPaymentId)
        : of(null),
    [workplaceId, journal?.plannedPaymentId],
    null,
  );
  const { data: currencies, isLoading: isLoadingCurrencies } = useObservable(
    () => currencyReadService.observeAll(),
    [],
    [],
  );
  const [peopleMeta, setPeopleMeta] = useState<{
    splitEligible: boolean;
    alreadyShared: boolean;
    linkedPerson?: { personId: PersonId; personName: string };
  }>({ splitEligible: false, alreadyShared: false });

  useEffect(() => {
    let active = true;
    async function loadPeopleMeta() {
      if (
        !journalId ||
        typeof peopleReadService?.getJournalForSplit !== 'function' ||
        typeof peopleReadService?.listPersonPickerGroups !== 'function'
      ) {
        return;
      }
      const [splitInfo, groups] = await Promise.all([
        peopleReadService.getJournalForSplit(workplaceId, journalId),
        peopleReadService.listPersonPickerGroups(workplaceId),
      ]);
      if (!active) return;
      const matchedGroup = groups.find(
        group =>
          !group.archived && transactions.some(tx => group.accountIds.includes(tx.accountId)),
      );
      setPeopleMeta({
        splitEligible: Boolean(splitInfo?.isEligible),
        alreadyShared: Boolean(splitInfo?.isAlreadyShared),
        linkedPerson: matchedGroup
          ? { personId: matchedGroup.personId as PersonId, personName: matchedGroup.personName }
          : undefined,
      });
    }
    void loadPeopleMeta();
    return () => {
      active = false;
    };
  }, [journalId, transactions, version, workplaceId]);

  const status = journal?.status;
  // keepPreviousData can still hold the previous journal's obligation while the
  // next journal's id is already on screen. That stale row must not enable Skip.
  const linkedPayment =
    linkedPlannedPayment && linkedPlannedPayment.id === journal?.plannedPaymentId
      ? linkedPlannedPayment
      : null;
  const plannedPaymentPending =
    !!journal?.plannedPaymentId &&
    (isLoadingPlannedPayment ||
      (linkedPlannedPayment != null && linkedPlannedPayment.id !== journal.plannedPaymentId));
  const isOrphaned =
    status === JournalStatus.PLANNED &&
    !!journal?.plannedPaymentId &&
    !plannedPaymentPending &&
    linkedPayment === null;

  const {
    handleDelete,
    handleCopy,
    handlePost,
    handleRevertToScheduled,
    handleSkip,
    pendingAction,
  } = useJournalDetailsActions({
    workplaceId,
    journalId,
    amount: journal?.totalAmount ?? 0,
    currencyCode: journal?.currencyCode ?? '',
    status,
    plannedPaymentId: journal?.plannedPaymentId,
    journalDate: journal?.journalDate,
  });

  const handleEdit = useCallback(() => {
    if (!journalId) return;

    let sourceAccountId: string | undefined;
    let destinationAccountId: string | undefined;
    let type: 'expense' | 'income' | 'transfer' | undefined;
    let mode: 'simple' | 'advanced' | undefined;

    if (transactions.length === 2) {
      const credit = transactions.find(t => t.transactionType === TransactionType.CREDIT);
      const debit = transactions.find(t => t.transactionType === TransactionType.DEBIT);
      if (credit && debit) {
        sourceAccountId = credit.accountId;
        destinationAccountId = debit.accountId;
        mode = 'simple';
        if (credit.accountType && debit.accountType) {
          type = inferSimpleTabTypeFromTwoLegs(credit.accountType, debit.accountType);
        }
      }
    } else if (transactions.length > 2) {
      mode = 'advanced';
    }

    AppNavigation.toJournalEntry({
      journalId,
      initialDate: journal ? new Date(journal.journalDate).toISOString() : undefined,
      sourceAccountId,
      destinationAccountId,
      amount: journal ? String(journal.totalAmount) : undefined,
      notes: journal?.notes || undefined,
      description: journal?.description || undefined,
      params: {
        ...(mode ? { mode } : {}),
        ...(type ? { type } : {}),
      },
    });
  }, [journalId, transactions, journal]);

  const balanceEvaluation = useMemo(
    () =>
      journal && !isLoadingTransactions && !isLoadingCurrencies
        ? evaluateJournalBalance({
            journalCurrency: journal.currencyCode,
            precisionByCurrency: new Map(currencies.map(item => [item.code, item.precision])),
            lines: transactions.map(item => ({
              id: item.id,
              accountId: item.accountId,
              accountCurrency: item.currencyCode,
              amount: item.amount,
              exchangeRate: item.exchangeRate,
              transactionType: item.transactionType,
            })),
          })
        : undefined,
    [journal, transactions, currencies, isLoadingTransactions, isLoadingCurrencies],
  );
  const flowSign = useMemo(() => {
    const lines = transactions.flatMap(item => {
      if (!item.accountType) return [];
      const journalValue = balanceEvaluation?.lineValues.find(
        line => line.id === item.id,
      )?.journalAmount;
      return [
        {
          accountType: item.accountType,
          transactionType: item.transactionType,
          amount: journalValue ?? item.amount,
        },
      ];
    });
    return lines.length > 0 ? journalFlowSign(lines) : displayTypeFlowSign(journal?.displayType);
  }, [transactions, balanceEvaluation, journal?.displayType]);

  const presentation = useMemo(
    () =>
      journal
        ? buildJournalDetailsPresentation({
            journal,
            transactions,
            summaryContext: {
              evaluation: balanceEvaluation,
              flowSign,
              entryCount: transactions.length,
              today,
              hourCycle: resolvedHourCycle,
            },
            linkedPayment,
            onRevertToScheduled: handleRevertToScheduled,
            copyTone,
          })
        : null,
    [
      journal,
      transactions,
      balanceEvaluation,
      flowSign,
      today,
      resolvedHourCycle,
      linkedPayment,
      handleRevertToScheduled,
      copyTone,
    ],
  );

  const details = useMemo((): JournalDetailsSections | null => {
    if (!journal || !presentation) return null;
    const { summary, entries, schedule, timestamps, links } = presentation;
    return {
      journalId: journal.id,
      summary,
      note: journal.notes || undefined,
      planned:
        status === JournalStatus.PLANNED
          ? {
              notice: isOrphaned ? ORPHANED_PLANNED_JOURNAL_NOTICE : undefined,
              move: plannedMove(
                entries,
                journal.displayType,
                !!balanceEvaluation && isJournalFullyValued(balanceEvaluation),
              ),
              onPost: handlePost,
              onSkip:
                journal.plannedPaymentId && !isOrphaned && !plannedPaymentPending
                  ? handleSkip
                  : undefined,
              pending: pendingAction ?? undefined,
            }
          : undefined,
      entries,
      peopleActions:
        status === JournalStatus.POSTED &&
        !journal.originalJournalId &&
        !journal.reversingJournalId &&
        (peopleMeta.splitEligible || peopleMeta.linkedPerson)
          ? {
              ...(peopleMeta.splitEligible
                ? {
                    splitLabel: peopleMeta.alreadyShared
                      ? 'Edit split with people'
                      : 'Split with people',
                    onSplitWithPeople: () => AppNavigation.toSplitJournalEntry({ journalId }),
                  }
                : {}),
              ...(peopleMeta.linkedPerson
                ? {
                    settlePersonName: peopleMeta.linkedPerson.personName,
                    onSettleWithPerson: () =>
                      AppNavigation.toTransferRepayment({
                        personId: peopleMeta.linkedPerson!.personId,
                      }),
                  }
                : {}),
            }
          : undefined,
      balanceEvaluation,
      budget,
      schedule,
      source,
      history: {
        ...history,
        onOpenFullLog: () =>
          AppNavigation.toAuditLog({ entityType: 'journal', entityId: journalId }),
        timestamps,
        links,
      },
    };
  }, [
    journal,
    journalId,
    status,
    balanceEvaluation,
    isOrphaned,
    plannedPaymentPending,
    presentation,
    peopleMeta,
    budget,
    source,
    history,
    handlePost,
    handleSkip,
    pendingAction,
  ]);

  return {
    isLoading: isLoadingTransactions || isLoadingJournal || isLoadingCurrencies,
    headerActions: {
      onCopy: handleCopy,
      onEdit: handleEdit,
      onDelete: handleDelete,
    },
    onBack: AppNavigation.back,
    details,
  };
}
