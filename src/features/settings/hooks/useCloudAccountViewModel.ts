import { useCallback, useContext, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppRestartContext } from '@/src/contexts/app-shell/AppRestartProvider';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { toast } from '@/src/services/feedback/alerts';
import type { Session } from '@supabase/supabase-js';
import type { WorkplaceId } from '@/src/types/ids';
import {
  cloudAuthService,
  cloudSignOutService,
  isCloudWorkplaceUploadEnabled,
  isSupabaseConfigured,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncDisclosureRequiredError,
  SyncNotConfiguredError,
  SyncUploadGatedError,
  SyncWorkplaceAlreadyLocalError,
  SyncWorkplaceAlreadyPublishedError,
  SyncWorkplaceDeletionExpiredError,
  SyncWorkplaceDeletionPendingError,
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
  workplaceSyncWorker,
  type DeviceEnrollment,
  type LocalWorkplaceSummary,
  type OwnedWorkplace,
  type PendingDeletionWorkplace,
  type SignOutWorkSummary,
  type SyncMode,
} from '@/src/services/sync';

function formatCloudAccountError(cause: unknown): string {
  if (cause instanceof SyncNotConfiguredError) return CLOUD_ACCOUNT_STRINGS.notConfigured;
  if (cause instanceof SyncAuthRequiredError) return CLOUD_ACCOUNT_STRINGS.authRequiredError;
  if (cause instanceof SyncDeviceNotEnrolledError)
    return CLOUD_ACCOUNT_STRINGS.deviceNotEnrolledError;
  if (cause instanceof SyncAccessDeniedError) return CLOUD_ACCOUNT_STRINGS.accessDeniedError;
  if (cause instanceof SyncContractVersionUnsupportedError)
    return CLOUD_ACCOUNT_STRINGS.contractUnsupportedError;
  if (cause instanceof SyncUploadGatedError) return CLOUD_ACCOUNT_STRINGS.uploadGatedError;
  if (cause instanceof SyncDisclosureRequiredError)
    return CLOUD_ACCOUNT_STRINGS.disclosureRequiredError;
  if (cause instanceof SyncWorkplaceAlreadyPublishedError)
    return CLOUD_ACCOUNT_STRINGS.alreadyPublishedError;
  if (cause instanceof SyncWorkplaceAlreadyLocalError)
    return CLOUD_ACCOUNT_STRINGS.alreadyLocalError;
  if (cause instanceof SyncWorkplaceDeletionPendingError)
    return CLOUD_ACCOUNT_STRINGS.deletionPendingError;
  if (cause instanceof SyncWorkplaceDeletionExpiredError)
    return CLOUD_ACCOUNT_STRINGS.deletionExpiredError;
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
  const enrollment = await cloudAuthService.enrollCurrentDevice();
  const [{ workplaces }, localWorkplaces, pendingDeletionRes] = await Promise.all([
    cloudAuthService.listOwnedCloudWorkplaces(enrollment),
    workplaceSnapshotSyncService.listLocalWorkplaces(),
    workplaceCloudDeletionService
      .listPendingDeletionWorkplaces({ enrollment })
      .catch(() => ({ workplaces: [] as PendingDeletionWorkplace[] })),
  ]);
  return {
    session,
    enrollment,
    workplaces,
    pendingDeletionWorkplaces: pendingDeletionRes.workplaces,
    localWorkplaces,
  };
}

export function useCloudAccountViewModel() {
  const appRestart = useContext(AppRestartContext);
  const configured = isSupabaseConfigured();
  const uploadEnabled = isCloudWorkplaceUploadEnabled();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [enrollment, setEnrollment] = useState<DeviceEnrollment | null>(null);
  const [workplaces, setWorkplaces] = useState<OwnedWorkplace[]>([]);
  const [pendingDeletionWorkplaces, setPendingDeletionWorkplaces] = useState<
    PendingDeletionWorkplace[]
  >([]);
  const [localWorkplaces, setLocalWorkplaces] = useState<LocalWorkplaceSummary[]>([]);
  const [pendingPublishWorkplaceId, setPendingPublishWorkplaceId] = useState<WorkplaceId | null>(
    null,
  );
  const [signOutReview, setSignOutReview] = useState<SignOutWorkSummary | null>(null);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(configured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
    async (action: () => Promise<string | void>) => {
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const nextNotice = await action();
        applySnapshot(await loadCloudSnapshot(configured));
        if (nextNotice) setNotice(nextNotice);
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setLoading(false);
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
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [applySnapshot, configured]);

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
        return CLOUD_ACCOUNT_STRINGS.confirmationRequired;
      }
    });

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
      setError(formatCloudAccountError(cause));
    } finally {
      setSignOutBusy(false);
    }
  }, []);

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
      applySnapshot(await loadCloudSnapshot(configured));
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
      setSignOutWarning(formatCloudAccountError(cause));
      try {
        setSignOutReview(await cloudSignOutService.inspectPreSignOutState());
      } catch {
        // Keep last shown counts if inspection also fails
      }
    } finally {
      setSignOutBusy(false);
    }
  }, [applySnapshot, configured, enrollment]);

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
      setSession(null);
      setEnrollment(null);
      setWorkplaces([]);
      setPendingDeletionWorkplaces([]);
      setLocalWorkplaces([]);
      if (result.resetWarnings.length > 0) {
        toast.warning(
          'Your data was reset, but some local cleanup could not finish. Restart the app to retry it.',
        );
      }
      appRestart?.requireRestart({ type: 'RESET' });
    } catch (cause) {
      appRestart?.cancelReset();
      setError(formatCloudAccountError(cause));
    } finally {
      setSignOutBusy(false);
    }
  }, [appRestart, signOutReview]);

  const requestPublishWorkplace = (workplaceId: WorkplaceId) => {
    setError(null);
    setSignOutReview(null);
    setPendingPublishWorkplaceId(workplaceId);
  };

  const cancelPublishWorkplace = () => {
    setPendingPublishWorkplaceId(null);
  };

  const confirmPublishWorkplace = () => {
    if (!pendingPublishWorkplaceId) return;
    const targetId = pendingPublishWorkplaceId;
    void run(async () => {
      await workplaceSnapshotSyncService.publishLocalWorkplace(targetId, {
        disclosureAccepted: true,
        enrollment: enrollment ?? undefined,
      });
      setPendingPublishWorkplaceId(null);
      return CLOUD_ACCOUNT_STRINGS.publishSuccess;
    });
  };

  const downloadCloudWorkplace = (workplaceId: WorkplaceId) => {
    void run(async () => {
      await workplaceSnapshotSyncService.downloadCloudWorkplace(workplaceId, {
        enrollment: enrollment ?? undefined,
        activate: true,
      });
      return CLOUD_ACCOUNT_STRINGS.downloadSuccess;
    });
  };

  const restoreCloudWorkplace = (workplaceId: WorkplaceId) => {
    void run(async () => {
      await workplaceCloudDeletionService.restoreCloudWorkplace(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      return CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess;
    });
  };

  const syncWorkplaceNow = (workplaceId: WorkplaceId) => {
    void run(async () => {
      const result = await workplaceSyncWorker.syncNow(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      if (result.pausedForUnsupportedContract || result.skippedReason === 'update_required') {
        return CLOUD_ACCOUNT_STRINGS.updateRequiredToSync;
      }
      if (result.skippedReason === 'deletion_pending') {
        return CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel;
      }
      if (result.skippedReason === 'cloud_expired') {
        return CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel;
      }
      if (result.skippedReason === 'sync_off') {
        return CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel;
      }
      return CLOUD_ACCOUNT_STRINGS.syncSuccess;
    });
  };

  const setWorkplaceSyncMode = (workplaceId: WorkplaceId, mode: SyncMode) => {
    void run(async () => {
      const result = await workplaceSyncWorker.setSyncMode(workplaceId, mode, {
        enrollment: enrollment ?? undefined,
      });
      if (mode === 'off') {
        return CLOUD_ACCOUNT_STRINGS.syncPausedNotice;
      }
      if (result.pausedForUnsupportedContract || result.skippedReason === 'update_required') {
        return CLOUD_ACCOUNT_STRINGS.updateRequiredToSync;
      }
      if (result.skippedReason === 'deletion_pending') {
        return CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel;
      }
      if (result.skippedReason === 'cloud_expired') {
        return CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel;
      }
      return CLOUD_ACCOUNT_STRINGS.syncResumedNotice;
    });
  };

  const openPrivacyPolicy = () => {
    void Linking.openURL(AppConfig.links.privacyPolicyUrl);
  };

  return {
    configured,
    uploadEnabled,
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
    pendingPublishWorkplaceId,
    signOutReview,
    signOutBusy,
    signOutWarning,
    loading,
    error,
    notice,
    retry,
    signIn,
    signUp,
    signOut: requestSignOut,
    cancelSignOut,
    openExportBackup,
    syncBeforeSignOut,
    confirmSignOut,
    requestPublishWorkplace,
    cancelPublishWorkplace,
    confirmPublishWorkplace,
    downloadCloudWorkplace,
    restoreCloudWorkplace,
    syncWorkplaceNow,
    setWorkplaceSyncMode,
    openPrivacyPolicy,
  };
}
export type CloudAccountViewModel = ReturnType<typeof useCloudAccountViewModel>;
