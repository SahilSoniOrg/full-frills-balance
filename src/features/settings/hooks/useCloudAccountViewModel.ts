import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppRestartContext } from '@/src/contexts/app-shell/AppRestartProvider';
import {
  showPublishDisclosureConfirm,
  showSignOutResetConfirm,
} from '@/src/features/settings/components/syncSafetyConfirms';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { toast } from '@/src/services/feedback/alerts';
import { workplaceService } from '@/src/services/WorkplaceService';
import type { Session } from '@supabase/supabase-js';
import type { WorkplaceId } from '@/src/types/ids';
import {
  cloudAuthService,
  cloudSignOutService,
  isSyncError,
  listLocalWorkplacesWithSyncState,
  isSupabaseConfigured,
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
  workplaceSyncWorker,
  type DeviceEnrollment,
  type LocalWorkplaceSummary,
  type OwnedWorkplace,
  type PendingDeletionWorkplace,
  type SyncErrorCode,
} from '@/src/services/sync';

export type CloudAccountBusyReason = 'load' | 'refresh' | 'publish' | 'signOut' | null;

const SYNC_ERROR_MESSAGES: Partial<Record<SyncErrorCode, string>> = {
  not_configured: CLOUD_ACCOUNT_STRINGS.notConfigured,
  auth_required: CLOUD_ACCOUNT_STRINGS.authRequiredError,
  device_not_enrolled: CLOUD_ACCOUNT_STRINGS.deviceNotEnrolledError,
  access_denied: CLOUD_ACCOUNT_STRINGS.accessDeniedError,
  disclosure_required: CLOUD_ACCOUNT_STRINGS.disclosureRequiredError,
  already_published: CLOUD_ACCOUNT_STRINGS.alreadyPublishedError,
  already_local: CLOUD_ACCOUNT_STRINGS.alreadyLocalError,
  deletion_pending: CLOUD_ACCOUNT_STRINGS.deletionPendingError,
  deletion_expired: CLOUD_ACCOUNT_STRINGS.deletionExpiredError,
};

function formatCloudAccountError(cause: unknown): string {
  if (isSyncError(cause)) {
    const mapped = SYNC_ERROR_MESSAGES[cause.code];
    if (mapped) return mapped;
  }
  return cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error;
}

async function loadCloudSnapshot(configured: boolean): Promise<{
  session: Session | null;
  enrollment: DeviceEnrollment | null;
  workplaces: OwnedWorkplace[];
  pendingDeletionWorkplaces: PendingDeletionWorkplace[];
  localWorkplaces: LocalWorkplaceSummary[];
}> {
  if (!configured) {
    return {
      session: null,
      enrollment: null,
      workplaces: [],
      pendingDeletionWorkplaces: [],
      localWorkplaces: [],
    };
  }
  const session = await cloudAuthService.getSession();
  if (!session) {
    return {
      session: null,
      enrollment: null,
      workplaces: [],
      pendingDeletionWorkplaces: [],
      localWorkplaces: [],
    };
  }
  const enrollment = await cloudAuthService.resolveEnrollment();
  const [{ workplaces: cloudWorkplaces }, localWorkplaces] = await Promise.all([
    cloudAuthService.listCloudWorkplaces(enrollment),
    listLocalWorkplacesWithSyncState(),
  ]);
  const workplaces: OwnedWorkplace[] = [];
  const pendingDeletionWorkplaces: PendingDeletionWorkplace[] = [];
  for (const workplace of cloudWorkplaces) {
    if (workplace.lifecycleStatus === 'active') {
      const { lifecycleStatus, ...ownedWorkplace } = workplace;
      workplaces.push(ownedWorkplace);
    } else {
      pendingDeletionWorkplaces.push(workplace);
    }
  }
  return {
    session,
    enrollment,
    workplaces,
    pendingDeletionWorkplaces,
    localWorkplaces,
  };
}

function showNotice(notice: { severity: 'success' | 'info' | 'warning'; message: string } | void) {
  if (!notice) return;
  toast[notice.severity](notice.message);
}

export function useCloudAccountViewModel() {
  const configured = isSupabaseConfigured();
  const appRestart = useContext(AppRestartContext);
  const signOutLock = useRef(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [enrollment, setEnrollment] = useState<DeviceEnrollment | null>(null);
  const [workplaces, setWorkplaces] = useState<OwnedWorkplace[]>([]);
  const [pendingDeletionWorkplaces, setPendingDeletionWorkplaces] = useState<
    PendingDeletionWorkplace[]
  >([]);
  const [localWorkplaces, setLocalWorkplaces] = useState<LocalWorkplaceSummary[]>([]);
  const [busyReason, setBusyReason] = useState<CloudAccountBusyReason>(configured ? 'load' : null);
  const [error, setError] = useState<string | null>(null);

  const applySnapshot = useCallback(
    (snapshot: {
      session: Session | null;
      enrollment: DeviceEnrollment | null;
      workplaces: OwnedWorkplace[];
      pendingDeletionWorkplaces: PendingDeletionWorkplace[];
      localWorkplaces: LocalWorkplaceSummary[];
    }) => {
      setSession(snapshot.session);
      setEnrollment(snapshot.enrollment);
      setWorkplaces(snapshot.workplaces);
      setPendingDeletionWorkplaces(snapshot.pendingDeletionWorkplaces);
      setLocalWorkplaces(snapshot.localWorkplaces);
    },
    [],
  );

  const run = useCallback(
    async (
      action: () => Promise<{ severity: 'success' | 'info' | 'warning'; message: string } | void>,
      reason: 'refresh' | 'publish' = 'refresh',
    ) => {
      setBusyReason(reason);
      setError(null);
      try {
        const nextNotice = await action();
        applySnapshot(await loadCloudSnapshot(configured));
        showNotice(nextNotice);
        return true;
      } catch (cause) {
        setError(formatCloudAccountError(cause));
        return false;
      } finally {
        setBusyReason(current => (current === reason ? null : current));
      }
    },
    [applySnapshot, configured],
  );

  useEffect(() => {
    if (!configured) return;
    let active = true;
    void loadCloudSnapshot(true)
      .then(snapshot => {
        if (active) applySnapshot(snapshot);
      })
      .catch(cause => {
        if (active) setError(formatCloudAccountError(cause));
      })
      .finally(() => {
        if (active) setBusyReason(current => (current === 'load' ? null : current));
      });
    return () => {
      active = false;
    };
  }, [applySnapshot, configured]);

  const clearSnapshot = useCallback(() => {
    setSession(null);
    setEnrollment(null);
    setWorkplaces([]);
    setPendingDeletionWorkplaces([]);
    setLocalWorkplaces([]);
  }, []);
  const refreshSnapshot = useCallback(async () => {
    applySnapshot(await loadCloudSnapshot(configured));
  }, [applySnapshot, configured]);

  const openExportBackup = useCallback(() => {
    AppNavigation.toDataManagementSettings('data-export');
  }, []);

  const openPrivacyPolicy = () => {
    void Linking.openURL(AppConfig.links.privacyPolicyUrl);
  };

  const confirmSignOut = useCallback(async () => {
    if (signOutLock.current) return;
    signOutLock.current = true;
    setError(null);
    setBusyReason('signOut');
    analytics.track('factory_reset');
    appRestart?.beginReset();
    try {
      const result = await cloudSignOutService.confirmSignOutAndReset();
      clearSnapshot();
      if (result.resetWarnings.length > 0) {
        toast.warning(CLOUD_ACCOUNT_STRINGS.resetCleanupWarning);
      }
      appRestart?.requireRestart({ type: 'RESET' });
    } catch (cause) {
      appRestart?.cancelReset();
      setError(formatCloudAccountError(cause));
    } finally {
      signOutLock.current = false;
      setBusyReason(current => (current === 'signOut' ? null : current));
    }
  }, [appRestart, clearSnapshot]);

  const syncBeforeSignOut = useCallback(
    async function syncBeforeSignOut() {
      if (signOutLock.current) return;
      signOutLock.current = true;
      setError(null);
      setBusyReason('signOut');
      try {
        const result = await cloudSignOutService.syncBeforeSignOut({
          enrollment: enrollment ?? undefined,
        });
        await refreshSnapshot();
        const hasRemainingIssues =
          result.failedWorkplaceCount > 0 ||
          result.summary.pendingEditCount > 0 ||
          result.summary.pendingPublishCount > 0 ||
          result.summary.conflictCount > 0 ||
          result.summary.failedUploadCount > 0;
        const warning = hasRemainingIssues
          ? result.errors[0]
            ? `${CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning} (${result.errors[0]})`
            : CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning
          : null;
        if (!warning) toast.success(CLOUD_ACCOUNT_STRINGS.signOutSyncCleanNotice);
        showSignOutResetConfirm({
          summary: result.summary,
          warning,
          onExport: openExportBackup,
          onSyncBefore: () => {
            void syncBeforeSignOut();
          },
          onConfirm: () => {
            void confirmSignOut();
          },
        });
      } catch (cause) {
        const warning = formatCloudAccountError(cause);
        try {
          showSignOutResetConfirm({
            summary: await cloudSignOutService.inspectPreSignOutState(),
            warning,
            onExport: openExportBackup,
            onSyncBefore: () => {
              void syncBeforeSignOut();
            },
            onConfirm: () => {
              void confirmSignOut();
            },
          });
        } catch {
          setError(warning);
        }
      } finally {
        signOutLock.current = false;
        setBusyReason(current => (current === 'signOut' ? null : current));
      }
    },
    [confirmSignOut, enrollment, openExportBackup, refreshSnapshot],
  );

  const requestSignOut = useCallback(async () => {
    if (signOutLock.current) return;
    signOutLock.current = true;
    setError(null);
    setBusyReason('signOut');
    try {
      const summary = await cloudSignOutService.inspectPreSignOutState();
      showSignOutResetConfirm({
        summary,
        warning: null,
        onExport: openExportBackup,
        onSyncBefore: () => {
          void syncBeforeSignOut();
        },
        onConfirm: () => {
          void confirmSignOut();
        },
      });
    } catch (cause) {
      setError(formatCloudAccountError(cause));
    } finally {
      signOutLock.current = false;
      setBusyReason(current => (current === 'signOut' ? null : current));
    }
  }, [confirmSignOut, openExportBackup, syncBeforeSignOut]);

  const retry = () => run(async () => {});
  const signIn = () =>
    run(async () => {
      await cloudAuthService.signInWithEmail({ email: email.trim(), password });
      setPassword('');
    });
  const signUp = () =>
    run(async () => {
      const result = await cloudAuthService.signUpWithEmail({ email: email.trim(), password });
      setPassword('');
      if (result.user && !result.session) {
        return { severity: 'info' as const, message: CLOUD_ACCOUNT_STRINGS.confirmationRequired };
      }
    });

  const requestPublishWorkplace = (workplaceId: WorkplaceId) => {
    const workplace = localWorkplaces.find(item => item.workplaceId === workplaceId);
    if (!workplace) return;
    setError(null);
    showPublishDisclosureConfirm({
      workplaceName: workplace.name,
      onOpenPrivacyPolicy: openPrivacyPolicy,
      onConfirm: () => {
        void run(async () => {
          await workplaceSnapshotSyncService.publishLocalWorkplace(workplaceId, {
            disclosureAccepted: true,
            enrollment: enrollment ?? undefined,
          });
          return { severity: 'success', message: CLOUD_ACCOUNT_STRINGS.publishSuccess };
        }, 'publish');
      },
    });
  };

  const downloadCloudWorkplace = (workplaceId: WorkplaceId) => {
    let downloadedLocalWorkplaceId: WorkplaceId | null = null;
    void run(async () => {
      const downloaded = await workplaceSnapshotSyncService.downloadCloudWorkplace(workplaceId, {
        enrollment: enrollment ?? undefined,
        activate: false,
      });
      downloadedLocalWorkplaceId = downloaded.workplaceId;
      return { severity: 'success', message: CLOUD_ACCOUNT_STRINGS.downloadSuccess };
    }).then(succeeded => {
      if (!succeeded || !downloadedLocalWorkplaceId) return;
      workplaceService.publishActiveWorkplace(downloadedLocalWorkplaceId);
    });
  };

  const restoreCloudWorkplace = (workplaceId: WorkplaceId) => {
    void run(async () => {
      await workplaceCloudDeletionService.restoreCloudWorkplace(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      return { severity: 'success', message: CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess };
    });
  };

  const syncWorkplaceNow = (workplaceId: WorkplaceId) => {
    void run(async () => {
      const result = await workplaceSyncWorker.syncNow(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      return syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncSuccess);
    });
  };

  return {
    configured,
    privacyPolicyUrl: AppConfig.links.privacyPolicyUrl,
    email,
    setEmail,
    password,
    setPassword,
    session,
    enrollment,
    workplaces,
    pendingDeletionWorkplaces,
    localWorkplaces,
    busyReason,
    error,
    retry,
    signIn,
    signUp,
    signOut: requestSignOut,
    openExportBackup,
    requestPublishWorkplace,
    downloadCloudWorkplace,
    restoreCloudWorkplace,
    syncWorkplaceNow,
    openPrivacyPolicy,
  };
}
export type CloudAccountViewModel = ReturnType<typeof useCloudAccountViewModel>;
