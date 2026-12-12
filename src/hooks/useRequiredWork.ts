import { useObservable } from '@/src/hooks/useObservable';
import {
  booksGapDays,
  type SpendableAccountFreshness,
} from '@/src/services/simulation/booksFreshness';
import { safeToSpendReadModel } from '@/src/services/simulation/SafeToSpendReadModel';
import { smsService } from '@/src/services/sms-service';
import { workplaceConflictResolutionService } from '@/src/services/sync';
import {
  countCaptureReviewItems,
  subscribeToCaptureChanges,
} from '@/src/services/transaction-intelligence/captureReviewService';
import type { WorkplaceId } from '@/src/types/ids';
import { combineLatest, EMPTY, from, Observable } from 'rxjs';
import { map, startWith, switchMap } from 'rxjs/operators';

export interface RequiredWork {
  syncIssues: number;
  failedImports: boolean;
  pendingImports: number;
  categorization: number;
  overdueAccounts: number;
  accounts: SpendableAccountFreshness[];
  asOf: number;
  taskCount: number;
  loading: boolean;
  error: Error | null;
  retry: () => void;
}

function observeCaptureCount(workplaceId: WorkplaceId) {
  return new Observable<void>(subscriber =>
    subscribeToCaptureChanges(() => subscriber.next()),
  ).pipe(
    startWith(undefined),
    switchMap(() => from(countCaptureReviewItems(workplaceId))),
  );
}

export function countRequiredTasks(input: {
  syncIssues: number;
  failedImports: boolean;
  pendingImports: number;
  categorization: number;
  overdueAccounts: number;
}): number {
  return (
    Number(input.syncIssues > 0) +
    Number(input.failedImports || input.pendingImports > 0 || input.categorization > 0) +
    Number(input.overdueAccounts > 0)
  );
}

export function useRequiredWork(workplaceId: WorkplaceId, enabled = true): RequiredWork {
  const state = useObservable(
    () =>
      enabled
        ? combineLatest([
            workplaceConflictResolutionService.observeOpenConflictCount(workplaceId),
            workplaceConflictResolutionService.observeFailedValidationActions(workplaceId),
            smsService.observeInbox(workplaceId, 1, { status: 'failed' }),
            smsService.observeUnprocessedCount(workplaceId),
            observeCaptureCount(workplaceId),
            safeToSpendReadModel.forWorkplace(workplaceId).watch(),
          ]).pipe(
            map(([conflicts, rejected, failed, pendingImports, categorization, forecast]) => {
              const overdueAccounts = (forecast.accountFreshness ?? []).filter(account => {
                const age = booksGapDays(account.latestEvidenceAt, forecast.asOf);
                return age !== null && age >= 7;
              }).length;
              return {
                syncIssues: conflicts + rejected.length,
                failedImports: failed.length > 0,
                pendingImports,
                categorization,
                overdueAccounts,
                accounts: forecast.accountFreshness ?? [],
                asOf: forecast.asOf,
                forecastQuality: forecast.quality ?? 'ready',
                forecastError:
                  forecast.staleReason === 'failed' ||
                  (forecast.quality === 'unavailable' &&
                    forecast.projectionError !== 'Refreshing forecast'),
              };
            }),
          )
        : EMPTY,
    [workplaceId, enabled],
    null,
    { resetKey: workplaceId, keepPreviousData: false },
  );
  const value = state.data;
  const error =
    state.error ?? (value?.forecastError ? new Error('Could not refresh account balances.') : null);
  return {
    syncIssues: value?.syncIssues ?? 0,
    failedImports: value?.failedImports ?? false,
    pendingImports: value?.pendingImports ?? 0,
    categorization: value?.categorization ?? 0,
    overdueAccounts: value?.overdueAccounts ?? 0,
    accounts: value?.accounts ?? [],
    asOf: value?.asOf ?? 0,
    taskCount: value ? countRequiredTasks(value) : 0,
    loading: state.isLoading || (!!value && value.forecastQuality !== 'ready' && !error),
    error,
    retry: () => {
      if (value?.forecastError) safeToSpendReadModel.refresh(workplaceId);
      state.retry();
    },
  };
}
