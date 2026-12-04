import { useCallback, useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { Session } from '@supabase/supabase-js';
import type { WorkplaceId } from '@/src/types/ids';
import {
  cloudAuthService,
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
  workplaceSnapshotSyncService,
  workplaceSyncWorker,
  type DeviceEnrollment,
  type LocalWorkplaceSummary,
  type OwnedWorkplace,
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
  return cause instanceof Error ? cause.message : CLOUD_ACCOUNT_STRINGS.error;
}

async function loadCloudSnapshot(configured: boolean): Promise<{
  session: Session | null;
  enrollment: DeviceEnrollment | null;
  workplaces: OwnedWorkplace[];
  localWorkplaces: LocalWorkplaceSummary[];
}> {
  if (!configured) {
    return { session: null, enrollment: null, workplaces: [], localWorkplaces: [] };
  }
  const session = await cloudAuthService.getSession();
  if (!session) {
    return { session: null, enrollment: null, workplaces: [], localWorkplaces: [] };
  }
  const enrollment = await cloudAuthService.enrollCurrentDevice();
  const [{ workplaces }, localWorkplaces] = await Promise.all([
    cloudAuthService.listOwnedCloudWorkplaces(enrollment),
    workplaceSnapshotSyncService.listLocalWorkplaces(),
  ]);
  return { session, enrollment, workplaces, localWorkplaces };
}

export function useCloudAccountViewModel() {
  const configured = isSupabaseConfigured();
  const uploadEnabled = isCloudWorkplaceUploadEnabled();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [enrollment, setEnrollment] = useState<DeviceEnrollment | null>(null);
  const [workplaces, setWorkplaces] = useState<OwnedWorkplace[]>([]);
  const [localWorkplaces, setLocalWorkplaces] = useState<LocalWorkplaceSummary[]>([]);
  const [pendingPublishWorkplaceId, setPendingPublishWorkplaceId] = useState<WorkplaceId | null>(
    null,
  );
  const [loading, setLoading] = useState(configured);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applySnapshot = useCallback(
    (snapshot: {
      session: Session | null;
      enrollment: DeviceEnrollment | null;
      workplaces: OwnedWorkplace[];
      localWorkplaces: LocalWorkplaceSummary[];
    }) => {
      setSession(snapshot.session);
      setEnrollment(snapshot.enrollment);
      setWorkplaces(snapshot.workplaces);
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
  const signOut = () =>
    run(async () => {
      setPendingPublishWorkplaceId(null);
      await cloudAuthService.signOut();
    });

  const requestPublishWorkplace = (workplaceId: WorkplaceId) => {
    setError(null);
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

  const syncWorkplaceNow = (workplaceId: WorkplaceId) => {
    void run(async () => {
      const result = await workplaceSyncWorker.syncNow(workplaceId, {
        enrollment: enrollment ?? undefined,
      });
      if (result.pausedForUnsupportedContract || result.skippedReason === 'update_required') {
        return CLOUD_ACCOUNT_STRINGS.updateRequiredToSync;
      }
      return CLOUD_ACCOUNT_STRINGS.syncSuccess;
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
    localWorkplaces,
    pendingPublishWorkplaceId,
    loading,
    error,
    notice,
    retry,
    signIn,
    signUp,
    signOut,
    requestPublishWorkplace,
    cancelPublishWorkplace,
    confirmPublishWorkplace,
    downloadCloudWorkplace,
    syncWorkplaceNow,
    openPrivacyPolicy,
  };
}
export type CloudAccountViewModel = ReturnType<typeof useCloudAccountViewModel>;
