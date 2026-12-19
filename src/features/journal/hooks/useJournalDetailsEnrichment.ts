import { useCallback, useMemo } from 'react';
import { combineLatest, from, of } from 'rxjs';
import { map } from 'rxjs/operators';
import { useObservable } from '@/src/hooks/useObservable';
import { useEffectivePrivacyMode } from '@/src/contexts/PrivacyScope';
import { showDetachFromJournalConfirm } from '@/src/components/transaction-capture/showDetachFromJournalConfirm';
import { smsService } from '@/src/services/sms-service';
import { budgetReadService } from '@/src/services/budget/budgetReadService';
import { observeAuditTrail } from '@/src/services/audit-service';
import { accountQueries } from '@/src/services/accounts/accountQueries';
import { journalReadService } from '@/src/services/journal/journalReadService';
import { AccountType } from '@/src/types/enums';
import type { JournalId, WorkplaceId } from '@/src/types/ids';
import type { DisplayTransaction } from '@/src/types/domainReadModels';
import type { JournalLinkConfirmTarget } from '@/src/components/transaction-capture/attachToJournalConfirm';
import type { ResolvedHourCycle } from '@/src/utils/hourCycle';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import type { JournalSourceModel } from '../journalDetailsPresentation';
import { journalHistoryAccountIds, mapJournalHistory } from '../journalHistoryPresentation';
import { buildJournalSource, type JournalSourceInfo } from '../journalSourcePresentation';

/** Metadata is read once per journal version; linked inbox rows stay observable. */
export function useJournalSource(
  journalId: JournalId,
  workplaceId: WorkplaceId,
  journalVersion: number,
  options?: {
    journal: JournalLinkConfirmTarget | null | undefined;
    defaultCurrencyCode: string;
    hourCycle: ResolvedHourCycle;
  },
) {
  const { data, error, retry } = useObservable<JournalSourceInfo>(
    () =>
      journalId
        ? combineLatest([
            from(journalReadService.findMetadataByJournalId(journalId, workplaceId)),
            smsService.observeAllByLinkedJournalId(workplaceId, journalId),
          ]).pipe(map(([metadata, inboxRecords]) => buildJournalSource(metadata, inboxRecords)))
        : of({}),
    [journalId, workplaceId, journalVersion],
    {},
    { keepPreviousData: false },
  );
  const privateMode = useEffectivePrivacyMode();
  const hasError = !!error;
  const journal = options?.journal;
  const defaultCurrencyCode = options?.defaultCurrencyCode;
  const hourCycle = options?.hourCycle;

  const onDetachSms = useCallback(
    (inboxRecordId: string) => {
      if (!journal || !defaultCurrencyCode || !hourCycle) return;
      const linked = data.sms?.find(item => item.inboxRecordId === inboxRecordId);
      const channel =
        linked?.channel === 'email' || linked?.channel === 'voice' ? linked.channel : 'sms';
      showDetachFromJournalConfirm({
        workplaceId,
        inboxId: inboxRecordId,
        channel,
        journal,
        journalLabel:
          journal.description?.trim() || journal.semanticLabel?.trim() || 'this journal',
        hourCycle,
        defaultCurrencyCode,
        privateMode,
        onSuccess: retry,
      });
    },
    [data.sms, defaultCurrencyCode, hourCycle, journal, privateMode, retry, workplaceId],
  );

  const firstLinkedInboxId = useMemo(
    () => data.sms?.find(item => item.inboxRecordId)?.inboxRecordId,
    [data.sms],
  );

  const onOpenSmsInbox = useCallback(() => {
    if (!firstLinkedInboxId) return;
    AppNavigation.toTransactionInbox({
      filter: 'processed',
      focusRecordId: firstLinkedInboxId,
      linkedJournalId: journalId,
    });
  }, [firstLinkedInboxId, journalId]);

  return useMemo(
    (): JournalSourceModel => ({
      ...data,
      error: hasError,
      onRetry: retry,
      onOpenSmsInbox: firstLinkedInboxId ? onOpenSmsInbox : undefined,
      onDetachSms: data.sms?.some(item => item.inboxRecordId) ? onDetachSms : undefined,
    }),
    [data, firstLinkedInboxId, hasError, onDetachSms, onOpenSmsInbox, retry],
  );
}

export function useJournalBudgetImpact(
  workplaceId: WorkplaceId,
  transactions: DisplayTransaction[],
  journalDate: number | undefined,
  today: number,
) {
  const expenseIds = useMemo(
    () =>
      [
        ...new Set(
          transactions
            .filter(item => item.accountType === AccountType.EXPENSE)
            .map(item => item.accountId),
        ),
      ].sort(),
    [transactions],
  );
  const { data, error, retry } = useObservable(
    () =>
      journalDate !== undefined
        ? budgetReadService.observeForAccounts(workplaceId, expenseIds, journalDate, today)
        : of([]),
    [workplaceId, expenseIds.join(','), journalDate, today],
    [],
    { keepPreviousData: false },
  );
  const hasError = !!error;
  return useMemo(
    () => ({ budgets: data, error: hasError, onRetry: retry }),
    [data, hasError, retry],
  );
}

export function useJournalHistory(
  journalId: JournalId,
  workplaceId: WorkplaceId,
  transactions: DisplayTransaction[],
) {
  const audit = useObservable(
    () => observeAuditTrail('journal', journalId, workplaceId),
    [journalId, workplaceId],
    [],
    { keepPreviousData: false },
  );
  const historyAccountIds = useMemo(() => journalHistoryAccountIds(audit.data), [audit.data]);
  const { data: historyAccounts } = useObservable(
    () =>
      historyAccountIds.length > 0
        ? accountQueries.observeByIdsWithDeleted(workplaceId, historyAccountIds)
        : of([]),
    [workplaceId, historyAccountIds.join(',')],
    [],
  );
  const events = useMemo(
    () =>
      mapJournalHistory(
        audit.data,
        Object.fromEntries([
          ...historyAccounts.map(account => [
            account.id,
            { name: account.name, currency: account.currencyCode },
          ]),
          ...transactions.map(item => [
            item.accountId,
            { name: item.accountName ?? '', currency: item.currencyCode },
          ]),
        ]),
      ),
    [audit.data, historyAccounts, transactions],
  );
  const hasError = !!audit.error;
  return useMemo(
    () => ({
      events,
      loading: audit.isLoading,
      error: hasError,
      onRetry: audit.retry,
      workplaceId,
    }),
    [events, audit.isLoading, hasError, audit.retry, workplaceId],
  );
}
