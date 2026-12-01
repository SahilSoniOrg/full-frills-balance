import { RestartOptions } from '@/src/contexts/app-shell/AppRestartProvider';
import { useAfterDismiss } from '@/src/components/overlays/useAfterDismiss';
import { AppConfig } from '@/src/constants';
import { analytics } from '@/src/services/analytics';
import { alert, confirm, toast } from '@/src/services/feedback/alerts';
import { logger } from '@/src/services/observability/logger';
import { useCallback, useState } from 'react';

interface IntegrityResult {
  totalAccounts: number;
  discrepanciesFound: number;
  repairsSuccessful: number;
}

interface JournalBalanceAuditResult {
  journalsChecked: number;
  unbalanced: readonly unknown[];
}

interface UseDataMaintenanceActionsProps {
  runIntegrityCheck: (
    onProgress: (message: string, progress: number) => void,
  ) => Promise<IntegrityResult>;
  findUnbalancedJournals: () => Promise<JournalBalanceAuditResult>;
  reviewUnbalancedJournals: () => void;
  cleanupDatabase: () => Promise<{ deletedCount: number }>;
  resetApp: () => Promise<void>;
  requireRestart: (options: RestartOptions) => void;
}

export function useDataMaintenanceActions({
  runIntegrityCheck,
  findUnbalancedJournals,
  reviewUnbalancedJournals,
  cleanupDatabase,
  resetApp,
  requireRestart,
}: UseDataMaintenanceActionsProps) {
  const [isMaintenanceMode, setIsMaintenanceMode] = useState(false);
  const [integrityProgress, setIntegrityProgress] = useState(0);
  const [integrityProgressMessage, setIntegrityProgressMessage] = useState('');
  const [isAuditingBalances, setIsAuditingBalances] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedingProgress, setSeedingProgress] = useState(0);
  const [seedingProgressMessage, setSeedingProgressMessage] = useState('');
  const afterIntegrityDismiss = useAfterDismiss();

  const onFixIntegrity = useCallback(async () => {
    const dialogs = AppConfig.strings.settings.maintenanceDialogs;
    setIntegrityProgress(0);
    setIntegrityProgressMessage(dialogs.integrityStarting);
    setIsMaintenanceMode(true);
    try {
      const result = await runIntegrityCheck((message, progress) => {
        setIntegrityProgressMessage(message);
        setIntegrityProgress(progress);
      });
      afterIntegrityDismiss.run(() =>
        alert.show({
          title: dialogs.integrityCompleteTitle,
          message: dialogs.integrityCompleteMessage(
            result.totalAccounts,
            result.discrepanciesFound,
            result.repairsSuccessful,
          ),
        }),
      );
      analytics.trackFeatureUsage('data_management', 'integrity_check', {
        accounts_checked: result.totalAccounts,
        issues_found: result.discrepanciesFound,
        repairs_successful: result.repairsSuccessful,
      });
    } catch (error) {
      logger.error('[onFixIntegrity] Check failed', error);
      toast.error(dialogs.integrityFailed);
    } finally {
      setIsMaintenanceMode(false);
    }
  }, [afterIntegrityDismiss, runIntegrityCheck]);

  const onAuditJournalBalances = useCallback(async () => {
    const dialogs = AppConfig.strings.settings.maintenanceDialogs;
    setIsAuditingBalances(true);
    try {
      const { journalsChecked, unbalanced } = await findUnbalancedJournals();
      analytics.trackFeatureUsage('data_management', 'journal_balance_audit', {
        journals_checked: journalsChecked,
        unbalanced_found: unbalanced.length,
      });
      if (unbalanced.length === 0) {
        alert.show({
          title: dialogs.balanceAuditAllGoodTitle,
          message: dialogs.balanceAuditAllGoodMessage(journalsChecked),
        });
        return;
      }
      confirm.show({
        title: dialogs.balanceAuditFoundTitle,
        message: dialogs.balanceAuditFoundMessage(unbalanced.length, journalsChecked),
        confirmText: dialogs.balanceAuditReviewCta,
        onConfirm: reviewUnbalancedJournals,
      });
    } catch (error) {
      logger.error('[onAuditJournalBalances] Check failed', error);
      toast.error(dialogs.balanceAuditFailed);
    } finally {
      setIsAuditingBalances(false);
    }
  }, [findUnbalancedJournals, reviewUnbalancedJournals]);

  const onCleanup = useCallback(async () => {
    const dialogs = AppConfig.strings.settings.maintenanceDialogs;
    confirm.show({
      title: dialogs.cleanupTitle,
      message: dialogs.cleanupMessage,
      confirmText: dialogs.cleanupConfirm,
      destructive: true,
      onConfirm: async () => {
        try {
          setIsCleaning(true);
          const result = await cleanupDatabase();
          alert.show({
            title: dialogs.cleanupCompleteTitle,
            message: dialogs.cleanupCompleteMessage(result.deletedCount),
          });
          analytics.trackFeatureUsage('data_management', 'database_vacuum', {
            records_removed: result.deletedCount,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          alert.show({
            title: AppConfig.strings.alerts.error,
            message: dialogs.cleanupFailed(message),
            type: 'error',
          });
        } finally {
          setIsCleaning(false);
        }
      },
    });
  }, [cleanupDatabase]);

  const onFactoryReset = useCallback(async () => {
    const dialogs = AppConfig.strings.settings.maintenanceDialogs;
    confirm.show({
      title: dialogs.resetTitle,
      message: dialogs.resetMessage,
      confirmText: dialogs.resetConfirm,
      destructive: true,
      onConfirm: async () => {
        try {
          setIsResetting(true);
          analytics.trackFeatureUsage('data_management', 'factory_reset_initiated');
          await resetApp();
          analytics.trackFeatureUsage('data_management', 'factory_reset_completed');
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          alert.show({
            title: AppConfig.strings.alerts.error,
            message: dialogs.resetFailed(message),
            type: 'error',
          });
        } finally {
          setIsResetting(false);
        }
      },
    });
  }, [resetApp]);

  const onSeedMockData = useCallback(() => {
    const dialogs = AppConfig.strings.settings.maintenanceDialogs;
    confirm.show({
      title: dialogs.seedMockTitle,
      message: dialogs.seedMockMessage,
      confirmText: dialogs.seedMockConfirm,
      destructive: false,
      onConfirm: async () => {
        try {
          if (!__DEV__) {
            throw new Error('seedMockData is only available in development builds');
          }
          setIsSeeding(true);
          setSeedingProgress(0);
          setSeedingProgressMessage(dialogs.seedMockInit);
          const { mockDataSeederService } =
            await import('@/src/services/import/MockDataSeederService');
          const stats = await mockDataSeederService.seedMockData((message, progress) => {
            setSeedingProgressMessage(message);
            setSeedingProgress(progress ?? 0);
          });
          setIsSeeding(false);
          logger.info('[onSeedMockData] Seeding complete. Requesting restart...');
          analytics.trackFeatureUsage('settings', 'seed_mock_data', {
            accounts: stats.accounts,
            journals: stats.journals,
            transactions: stats.transactions,
          });
          requireRestart({
            type: 'SEED_MOCK',
            stats: {
              accounts: stats.accounts,
              journals: stats.journals,
              transactions: stats.transactions,
              skippedTransactions: 0,
            },
          });
        } catch (error) {
          setIsSeeding(false);
          const message = error instanceof Error ? error.message : String(error);
          logger.error('[onSeedMockData] Seeding failed', error);
          alert.show({
            title: AppConfig.strings.alerts.error,
            message: dialogs.seedMockFailed(message),
            type: 'error',
          });
        }
      },
    });
  }, [requireRestart]);

  return {
    isMaintenanceMode,
    isCleaning,
    isResetting,
    onFixIntegrity,
    onIntegrityOverlayDismiss: afterIntegrityDismiss.onDismiss,
    integrityProgress,
    integrityProgressMessage:
      integrityProgressMessage || AppConfig.strings.settings.maintenance.integrityWait,
    isAuditingBalances,
    onAuditJournalBalances,
    onCleanup,
    onFactoryReset,
    isSeeding,
    seedingProgress,
    seedingProgressMessage:
      seedingProgressMessage || AppConfig.strings.settings.maintenance.seedMockWait,
    onSeedMockData,
  };
}
