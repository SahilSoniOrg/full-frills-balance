import { AppConfig } from '@/src/constants/app-config';
import { accountQueryRepository } from '@/src/data/repositories/account';
import type { BatchImportData, CanonicalTransactionInboxRecord } from '@/src/types/importContracts';
import { importRepository } from '@/src/data/repositories/ImportRepository';
import { currencyInitService } from '@/src/services/currency-init-service';
import { exchangeRateService } from '@/src/services/exchange-rate-service';
import { rebuildAllAccountBalancesAfterImport } from '@/src/services/import/importAccountBalanceRebuild';
import { batchImportDataFromCanonical } from '@/src/services/import/canonicalImportAdapter';
import { backfillHistoricalExchangeRates } from '@/src/services/import/historicalExchangeRateBackfill';
import { forceRunCheck } from '@/src/services/integrity';
import { reactiveDataService } from '@/src/services/ReactiveDataService';
import { snapshotService } from '@/src/data/cache/SnapshotService';
import { smsPrivacyService } from '@/src/services/sms/SmsPrivacyService';
import { preferences } from '@/src/services/preferences';
import { widgetProjectionService } from '@/src/services/widgets/WidgetProjectionService';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { logger } from '@/src/services/observability/logger';
import { restorePublicationClaims } from './restorePublicationClaims';
import { toJournalStatus } from '@/src/data/repositories/importValueParsers';
import { JournalStatus } from '@/src/types/enums';
import { resolveJournalFxRate } from '@/src/domain/accounting/journalFx';
import type { WorkplaceId } from '@/src/types/ids';
import type {
  PreparedRestore,
  PublishRestoreOptions,
  RestoreHandoff,
  RestorePublicationCorrections,
} from './restoreTypes';

function usedCurrencyCodes(data: BatchImportData, defaultCurrency: string): string[] {
  const codes = new Set<string>();
  if (defaultCurrency) codes.add(defaultCurrency);
  data.accounts?.forEach(record => record.currencyCode && codes.add(record.currencyCode));
  data.journals?.forEach(record => record.currencyCode && codes.add(record.currencyCode));
  data.transactions?.forEach(record => record.currencyCode && codes.add(record.currencyCode));
  data.budgets?.forEach(record => record.currencyCode && codes.add(record.currencyCode));
  data.plannedPayments?.forEach(record => record.currencyCode && codes.add(record.currencyCode));
  data.transactionInboxRecords?.forEach((record: CanonicalTransactionInboxRecord) => {
    if (record.parsedCurrencyCode) codes.add(record.parsedCurrencyCode);
  });
  return [...codes].filter(Boolean);
}

function report(
  callback: PublishRestoreOptions['onProgress'],
  message: string,
  progress: number,
): void {
  callback?.(message, Math.min(1, Math.max(0, progress)));
}

function assertCorrections(corrections: RestorePublicationCorrections): void {
  if (!corrections.name.trim()) throw new Error('Restore publication requires a Workplace name');
  if (!corrections.icon.trim()) throw new Error('Restore publication requires a Workplace icon');
  if (!corrections.defaultCurrencyCode.trim()) {
    throw new Error('Restore publication requires a base currency');
  }
}

function assertOperationMatch(
  existing: { name: string; icon: string; defaultCurrencyCode: string },
  corrections: RestorePublicationCorrections,
): void {
  if (
    existing.name !== corrections.name.trim() ||
    existing.icon !== corrections.icon.trim() ||
    existing.defaultCurrencyCode !== corrections.defaultCurrencyCode.trim().toUpperCase()
  ) {
    throw new Error('Restore operation ID is already owned by a different Workplace');
  }
}

async function runPostPublicationChecks(
  workplaceId: WorkplaceId,
  data: BatchImportData,
  defaultCurrency: string,
  callback: PublishRestoreOptions['onProgress'],
  warnings: string[],
): Promise<void> {
  try {
    await smsPrivacyService.cleanupLegacyContent(true);
  } catch (error) {
    logger.warn('[RestorePublication] Legacy SMS privacy cleanup failed after publication', {
      error,
    });
    warnings.push('Legacy SMS content cleanup failed');
  }
  reactiveDataService.clearCache(workplaceId);
  snapshotService.clearSnapshotsForWorkplace(workplaceId);
  snapshotService.resumeSnapshotsForWorkplace(workplaceId);
  try {
    await widgetProjectionService.clearWorkplace(workplaceId, preferences.device.activeWorkplaceId);
  } catch (error) {
    logger.warn('[RestorePublication] Widget projection cleanup failed after publication', {
      error,
    });
    warnings.push('Widget projection cleanup failed');
  } finally {
    widgetProjectionService.resumeWorkplace(workplaceId);
  }

  const currencies = usedCurrencyCodes(data, defaultCurrency);
  try {
    await forceRunCheck(workplaceId, (message, progress) =>
      report(callback, message, 0.86 + progress * 0.07),
    );
  } catch (error) {
    logger.warn('[RestorePublication] Integrity check failed after publication', { error });
    warnings.push('Post-import integrity check failed');
  }

  try {
    const workplaceAccounts = await accountQueryRepository.findAll(workplaceId);
    if (workplaceAccounts.length > 0) {
      await rebuildAllAccountBalancesAfterImport(
        workplaceId,
        workplaceAccounts,
        AppConfig.performance.import.postImportAccountRebuildConcurrency,
        (_account, completedAccounts, total) =>
          report(
            callback,
            `Rebuilding checkpoints (${completedAccounts}/${total})...`,
            0.93 + (completedAccounts / total) * 0.07,
          ),
      );
    }
  } catch (error) {
    logger.warn('[RestorePublication] Balance rebuild failed after publication', { error });
    warnings.push('Post-import balance rebuild failed');
  }

  // Fresh rates are useful after restore, but restoring imported books must work
  // offline. Refresh in the background and keep Detox runs deterministic.
  if (process.env.EXPO_PUBLIC_E2E !== '1') {
    for (const code of currencies) {
      void exchangeRateService.syncTodayRates(code).catch(error => {
        logger.warn(`[RestorePublication] Background exchange rate sync failed for ${code}`, {
          error,
        });
      });
    }
  }
}

/**
 * Publish a prepared restore under a stable operation ID.
 *
 * The only durable import write here is the atomic Workplace/books transaction. This
 * function deliberately does not register the Device, activate a Workplace, or write
 * User preferences; those belong to Setup finishers. Repeating the operation ID returns
 * the already-published shell after verifying its identity.
 */
export async function publishRestore(
  prepared: PreparedRestore,
  options: PublishRestoreOptions,
): Promise<RestoreHandoff> {
  const { operationId, corrections, onProgress } = options;
  assertCorrections(corrections);
  if (!operationId) throw new Error('Restore publication requires an operation ID');

  const normalizedCorrections = {
    name: corrections.name.trim(),
    icon: corrections.icon.trim(),
    defaultCurrencyCode: corrections.defaultCurrencyCode.trim().toUpperCase(),
  };
  // Claim before publication so interruption cannot create books whose source
  // identity was never recorded.
  restorePublicationClaims.claim(operationId, prepared.fingerprint);
  const warnings = [...prepared.warnings];
  const existing = await workplaceRepository.find(operationId);
  let published = existing;

  if (existing) {
    assertOperationMatch(existing, normalizedCorrections);
    report(onProgress, 'Restore already published; verifying Workplace...', 0.72);
  } else {
    const sourceData = batchImportDataFromCanonical(prepared.canonicalData);
    const postedJournalIds = new Set(
      sourceData.journals
        .filter(
          journal => !journal.deletedAt && toJournalStatus(journal.status) === JournalStatus.POSTED,
        )
        .map(journal => journal.id),
    );
    const journalById = new Map(sourceData.journals.map(journal => [journal.id, journal]));
    const accountCurrencyById = new Map(
      sourceData.accounts.map(account => [
        account.id,
        account.deletedAt ? undefined : account.currencyCode,
      ]),
    );
    const preserveTransactionIds = new Set(
      sourceData.transactions.flatMap(transaction => {
        if (!postedJournalIds.has(transaction.journalId)) return [];
        const journal = journalById.get(transaction.journalId);
        const accountCurrency = accountCurrencyById.get(transaction.accountId);
        if (!journal || !accountCurrency) return [];
        const rate = resolveJournalFxRate({
          accountCurrency,
          journalCurrency: journal.currencyCode,
          importedRate: transaction.exchangeRate,
        });
        return rate.source === 'missing' || rate.source === 'invalid' ? [transaction.id] : [];
      }),
    );
    report(onProgress, 'Preparing restored entries...', 0.12);
    const backfilled = await backfillHistoricalExchangeRates(sourceData, preserveTransactionIds);
    warnings.push(...backfilled.warnings);
    // The repository owns the database transaction and balance preparation. Keeping this
    // call as one operation is what prevents a partially published Workplace graph.
    report(onProgress, 'Saving restored Workplace...', 0.28);
    try {
      await currencyInitService.initialize();
      published = await importRepository.batchInsertNewWorkplace(
        {
          id: operationId,
          name: normalizedCorrections.name,
          icon: normalizedCorrections.icon,
          defaultCurrencyCode: normalizedCorrections.defaultCurrencyCode,
        },
        backfilled.data,
        (message, progress) => report(onProgress, message, 0.28 + (progress ?? 0) * 0.44),
        prepared.facts.workplacePreferences,
      );
    } catch (error) {
      // A concurrent invocation may have won the same operation ID between our read and
      // insert. Re-read before surfacing failure so retries remain idempotent.
      const published = await workplaceRepository.find(operationId);
      if (!published) throw error;
      assertOperationMatch(published, normalizedCorrections);
    }
  }

  published ??= await workplaceRepository.find(operationId);
  if (!published) throw new Error(`Restore Workplace was not published: ${operationId}`);
  assertOperationMatch(published, normalizedCorrections);

  // Workplace preferences are intentionally isolated from User preferences. Optional
  // chaining also keeps this seam easy to exercise with a minimal test double.
  const workplacePreferences = prepared.facts.workplacePreferences;
  if (workplacePreferences && Object.keys(workplacePreferences).length > 0) {
    preferences.workplace?.replace(operationId, workplacePreferences);
  }

  const data = batchImportDataFromCanonical(prepared.canonicalData);
  await runPostPublicationChecks(
    operationId,
    data,
    normalizedCorrections.defaultCurrencyCode,
    onProgress,
    warnings,
  );
  report(onProgress, 'Restore published successfully.', 1);

  return {
    operationId,
    workplaceId: operationId,
    publishedWorkplaceName: published.name,
    fingerprint: prepared.fingerprint,
    stats: { ...prepared.stats, workplaceId: operationId },
    facts: prepared.facts,
    warnings,
  };
}
