import { useCallback, useContext, useState, type Dispatch, type SetStateAction } from 'react';
import { AppRestartContext } from '@/src/contexts/app-shell/AppRestartProvider';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { toast } from '@/src/services/feedback/alerts';
import {
  cloudSignOutService,
  type DeviceEnrollment,
  type SignOutWorkSummary,
} from '@/src/services/sync';
import type { WorkplaceId } from '@/src/types/ids';

export function useCloudSignOut({
  enrollment,
  formatError,
  refreshSnapshot,
  clearSnapshot,
  setError,
  setNotice,
  setPendingPublishWorkplaceId,
}: {
  enrollment: DeviceEnrollment | null;
  formatError: (cause: unknown) => string;
  refreshSnapshot: () => Promise<void>;
  clearSnapshot: () => void;
  setError: Dispatch<SetStateAction<string | null>>;
  setNotice: Dispatch<SetStateAction<string | null>>;
  setPendingPublishWorkplaceId: Dispatch<SetStateAction<WorkplaceId | null>>;
}) {
  const appRestart = useContext(AppRestartContext);
  const [signOutReview, setSignOutReview] = useState<SignOutWorkSummary | null>(null);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null);
  const requestSignOut = useCallback(async () => {
    setError(null);
    setNotice(null);
    setSignOutWarning(null);
    setPendingPublishWorkplaceId(null);
    setSignOutBusy(true);
    try {
      const summary = await cloudSignOutService.inspectPreSignOutState();
      setSignOutReview(summary);
    } catch (cause) {
      setError(formatError(cause));
    } finally {
      setSignOutBusy(false);
    }
  }, [formatError, setError, setNotice, setPendingPublishWorkplaceId]);

  const cancelSignOut = useCallback(() => {
    setSignOutReview(null);
    setSignOutWarning(null);
  }, []);

  const openExportBackup = useCallback(() => {
    AppNavigation.toDataManagementSettings('data-export');
  }, []);

  const syncBeforeSignOut = useCallback(async () => {
    setError(null);
    setNotice(null);
    setSignOutWarning(null);
    setSignOutBusy(true);
    try {
      const result = await cloudSignOutService.syncBeforeSignOut({
        enrollment: enrollment ?? undefined,
      });
      setSignOutReview(result.summary);
      await refreshSnapshot();
      const hasRemainingIssues =
        result.failedWorkplaceCount > 0 ||
        result.summary.pendingEditCount > 0 ||
        result.summary.conflictCount > 0 ||
        result.summary.failedUploadCount > 0;
      if (hasRemainingIssues) {
        const detail = result.errors[0]
          ? `${CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning} (${result.errors[0]})`
          : CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning;
        setSignOutWarning(detail);
      } else {
        setNotice(CLOUD_ACCOUNT_STRINGS.signOutSyncCleanNotice);
      }
    } catch (cause) {
      setSignOutWarning(formatError(cause));
      try {
        setSignOutReview(await cloudSignOutService.inspectPreSignOutState());
      } catch {
        // Keep last shown counts if inspection also fails
      }
    } finally {
      setSignOutBusy(false);
    }
  }, [enrollment, formatError, refreshSnapshot, setError, setNotice]);

  const confirmSignOut = useCallback(async () => {
    if (!signOutReview) return;
    setError(null);
    setNotice(null);
    setSignOutBusy(true);
    analytics.track('factory_reset');
    appRestart?.beginReset();
    try {
      const result = await cloudSignOutService.confirmSignOutAndReset();
      setSignOutReview(null);
      setSignOutWarning(null);
      setPendingPublishWorkplaceId(null);
      clearSnapshot();
      if (result.resetWarnings.length > 0) {
        toast.warning(CLOUD_ACCOUNT_STRINGS.resetCleanupWarning);
      }
      appRestart?.requireRestart({ type: 'RESET' });
    } catch (cause) {
      appRestart?.cancelReset();
      setError(formatError(cause));
    } finally {
      setSignOutBusy(false);
    }
  }, [
    appRestart,
    clearSnapshot,
    formatError,
    setError,
    setNotice,
    setPendingPublishWorkplaceId,
    signOutReview,
  ]);

  return {
    signOutReview,
    setSignOutReview,
    signOutBusy,
    signOutWarning,
    requestSignOut,
    cancelSignOut,
    openExportBackup,
    syncBeforeSignOut,
    confirmSignOut,
  };
}
