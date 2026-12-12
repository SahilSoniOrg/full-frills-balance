import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppRestartContext } from '@/src/contexts/app-shell/AppRestartProvider';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { clearSetupDraft, finishDeviceSetup } from '@/src/features/setup';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { useGlobalSyncStatus, type WorkplaceSyncStatusSummary } from '@/src/hooks/useSyncStatus';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import { Icon, parseIconName, type IconName } from '@/src/types/domainIcons';
import type { Session } from '@supabase/supabase-js';
import type { WorkplaceId } from '@/src/types/ids';
import { useLocalSearchParams } from 'expo-router';
import {
  cloudAuthService,
  cloudSignOutService,
  isSupabaseConfigured,
  isSyncError,
  listLocalWorkplacesWithSyncState,
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
  workplaceSyncWorker,
  type ActiveCloudWorkplace,
  type DeviceEnrollment,
  type EnrolledDevice,
  type LocalWorkplaceSummary,
  type PendingDeletionWorkplace,
  type SignOutWorkSummary,
  type SyncErrorCode,
} from '@/src/services/sync';

export type CloudAuthMode = 'signIn' | 'signUp';
type RowBusyAction = 'publish' | 'sync' | 'download' | 'restore' | 'revoke';

export interface UnifiedCloudWorkplace {
  id: string;
  localWorkplaceId: WorkplaceId | null;
  cloudWorkplaceId: string | null;
  name: string;
  icon: IconName;
  defaultCurrencyCode: string;
  isOnThisDevice: boolean;
  isActive: boolean;
  isSynced: boolean;
  localSummary: LocalWorkplaceSummary | null;
  liveStatus: WorkplaceSyncStatusSummary | null;
}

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

function isValidEmail(raw: string): boolean {
  const trimmed = raw.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

async function loadCloudSnapshot(configured: boolean): Promise<{
  session: Session | null;
  enrollment: DeviceEnrollment | null;
  workplaces: ActiveCloudWorkplace[];
  pendingDeletionWorkplaces: PendingDeletionWorkplace[];
  localWorkplaces: LocalWorkplaceSummary[];
  devices: EnrolledDevice[];
}> {
  if (!configured) {
    return {
      session: null,
      enrollment: null,
      workplaces: [],
      pendingDeletionWorkplaces: [],
      localWorkplaces: [],
      devices: [],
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
      devices: [],
    };
  }
  const enrollment = await cloudAuthService.resolveEnrollment();
  const [{ workplaces: cloudWorkplaces }, localWorkplaces, devices] = await Promise.all([
    cloudAuthService.listCloudWorkplaces(enrollment),
    listLocalWorkplacesWithSyncState(),
    cloudAuthService.listEnrolledDevices(enrollment).catch(() => [] as EnrolledDevice[]),
  ]);
  const workplaces: ActiveCloudWorkplace[] = [];
  const pendingDeletionWorkplaces: PendingDeletionWorkplace[] = [];
  for (const workplace of cloudWorkplaces) {
    if (workplace.lifecycleStatus === 'active') {
      workplaces.push(workplace);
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
    devices,
  };
}

export function useCloudAccountViewModel() {
  const configured = isSupabaseConfigured();
  const { setupName, publishWorkplaceId } = useLocalSearchParams<{
    setupName?: string;
    publishWorkplaceId?: string;
  }>();
  const workplace = useOptionalWorkplace();
  const appRestart = useContext(AppRestartContext);
  const globalSync = useGlobalSyncStatus();
  const signOutLock = useRef(false);
  const handledPublishIntent = useRef(false);

  const [authMode, setAuthMode] = useState<CloudAuthMode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [session, setSession] = useState<Session | null>(null);
  const [enrollment, setEnrollment] = useState<DeviceEnrollment | null>(null);
  const [workplaces, setWorkplaces] = useState<ActiveCloudWorkplace[]>([]);
  const [pendingDeletionWorkplaces, setPendingDeletionWorkplaces] = useState<
    PendingDeletionWorkplace[]
  >([]);
  const [localWorkplaces, setLocalWorkplaces] = useState<LocalWorkplaceSummary[]>([]);
  const [devices, setDevices] = useState<EnrolledDevice[]>([]);

  const [isLoading, setIsLoading] = useState(configured);
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [busyRow, setBusyRow] = useState<{ id: string; action: RowBusyAction } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sheet states
  const [publishTarget, setPublishTarget] = useState<{
    workplaceId: WorkplaceId;
    name: string;
  } | null>(null);
  const [signOutSheetOpen, setSignOutSheetOpen] = useState(false);
  const [signOutSummary, setSignOutSummary] = useState<SignOutWorkSummary | null>(null);
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null);
  const [isSyncingBeforeSignOut, setIsSyncingBeforeSignOut] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const applySnapshot = useCallback(
    (snapshot: {
      session: Session | null;
      enrollment: DeviceEnrollment | null;
      workplaces: ActiveCloudWorkplace[];
      pendingDeletionWorkplaces: PendingDeletionWorkplace[];
      localWorkplaces: LocalWorkplaceSummary[];
      devices: EnrolledDevice[];
    }) => {
      setSession(snapshot.session);
      setEnrollment(snapshot.enrollment);
      setWorkplaces(snapshot.workplaces);
      setPendingDeletionWorkplaces(snapshot.pendingDeletionWorkplaces);
      setLocalWorkplaces(snapshot.localWorkplaces);
      setDevices(snapshot.devices);
      if (snapshot.session && publishWorkplaceId && !handledPublishIntent.current) {
        const target = snapshot.localWorkplaces.find(
          item => item.workplaceId === publishWorkplaceId,
        );
        if (target && !target.cloudWorkplaceId) {
          handledPublishIntent.current = true;
          setPublishTarget({ workplaceId: target.workplaceId, name: target.name });
        }
      }
    },
    [publishWorkplaceId],
  );

  const refreshSnapshot = useCallback(async () => {
    applySnapshot(await loadCloudSnapshot(configured));
  }, [applySnapshot, configured]);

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
        if (active) setIsLoading(false);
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
    setDevices([]);
  }, []);

  const retry = useCallback(() => {
    setIsLoading(true);
    setError(null);
    void refreshSnapshot()
      .catch(cause => setError(formatCloudAccountError(cause)))
      .finally(() => setIsLoading(false));
  }, [refreshSnapshot]);

  const updateEmail = useCallback((value: string) => {
    setEmail(value);
    setEmailError(null);
  }, []);

  const updatePassword = useCallback((value: string) => {
    setPassword(value);
    setPasswordError(null);
  }, []);

  const toggleShowPassword = useCallback(() => {
    setShowPassword(prev => !prev);
  }, []);

  const validateAuthFields = useCallback((): boolean => {
    let valid = true;
    if (!isValidEmail(email)) {
      setEmailError(CLOUD_ACCOUNT_STRINGS.invalidEmailError);
      valid = false;
    } else {
      setEmailError(null);
    }
    if (password.length < 6) {
      setPasswordError(CLOUD_ACCOUNT_STRINGS.shortPasswordError);
      valid = false;
    } else {
      setPasswordError(null);
    }
    return valid;
  }, [email, password]);

  const submitAuth = useCallback(async () => {
    if (isAuthSubmitting || !validateAuthFields()) return;
    setIsAuthSubmitting(true);
    setError(null);
    try {
      if (authMode === 'signIn') {
        await cloudAuthService.signInWithEmail({ email: email.trim(), password });
        setPassword('');
        await refreshSnapshot();
      } else {
        const result = await cloudAuthService.signUpWithEmail({ email: email.trim(), password });
        setPassword('');
        await refreshSnapshot();
        if (result.user && !result.session) {
          toast.info(CLOUD_ACCOUNT_STRINGS.confirmationRequired);
        }
      }
    } catch (cause) {
      setError(formatCloudAccountError(cause));
    } finally {
      setIsAuthSubmitting(false);
    }
  }, [authMode, email, isAuthSubmitting, password, refreshSnapshot, validateAuthFields]);

  const requestPasswordReset = useCallback(async () => {
    if (isResettingPassword) return;
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setEmailError(CLOUD_ACCOUNT_STRINGS.forgotPasswordNeedEmail);
      return;
    }
    setIsResettingPassword(true);
    setError(null);
    try {
      await cloudAuthService.requestPasswordReset(trimmed);
      toast.info(CLOUD_ACCOUNT_STRINGS.forgotPasswordSent(trimmed));
    } catch (cause) {
      setError(formatCloudAccountError(cause));
    } finally {
      setIsResettingPassword(false);
    }
  }, [email, isResettingPassword]);

  const openPrivacyPolicy = useCallback(() => {
    void Linking.openURL(AppConfig.links.privacyPolicyUrl);
  }, []);

  const openExportBackup = useCallback(() => {
    AppNavigation.toDataManagementSettings('data-export');
  }, []);

  const requestPublishWorkplace = useCallback(
    (workplaceId: WorkplaceId) => {
      const workplace = localWorkplaces.find(item => item.workplaceId === workplaceId);
      if (!workplace) return;
      setError(null);
      setPublishTarget({ workplaceId, name: workplace.name });
    },
    [localWorkplaces],
  );

  const closePublishSheet = useCallback(() => {
    if (busyRow?.action === 'publish') return;
    setPublishTarget(null);
  }, [busyRow?.action]);

  const confirmPublishWorkplace = useCallback(async () => {
    if (!publishTarget || busyRow) return;
    const targetId = publishTarget.workplaceId;
    setBusyRow({ id: targetId, action: 'publish' });
    setError(null);
    try {
      await workplaceSnapshotSyncService.publishLocalWorkplace(targetId, {
        disclosureAccepted: true,
      });
      await refreshSnapshot();
      setPublishTarget(null);
      toast.success(CLOUD_ACCOUNT_STRINGS.publishSuccess);
    } catch (cause) {
      setError(formatCloudAccountError(cause));
      setPublishTarget(null);
    } finally {
      setBusyRow(null);
    }
  }, [busyRow, publishTarget, refreshSnapshot]);

  const downloadCloudWorkplace = useCallback(
    async (workplaceId: WorkplaceId, name: string) => {
      if (busyRow) return;
      const hadNoLocalWorkplaces = localWorkplaces.length === 0;
      const isSetupRestore = hadNoLocalWorkplaces && Boolean(setupName?.trim());
      if (hadNoLocalWorkplaces && !workplace && !setupName?.trim()) {
        setError(CLOUD_ACCOUNT_STRINGS.setupNameRequired);
        return;
      }
      setBusyRow({ id: workplaceId, action: 'download' });
      setError(null);
      try {
        const downloaded = await workplaceSnapshotSyncService.downloadCloudWorkplace(workplaceId, {
          activate: hadNoLocalWorkplaces && !setupName,
        });
        if (hadNoLocalWorkplaces && setupName) {
          const trimmedSetupName = setupName.trim();
          if (!trimmedSetupName) throw new Error('Display name is required');
          finishDeviceSetup({ displayName: { value: trimmedSetupName, source: 'user_entered' } });
          clearSetupDraft();
          workplaceService.publishActiveWorkplace(downloaded.workplaceId);
        }
        if (!isSetupRestore) await refreshSnapshot();
        if (hadNoLocalWorkplaces) {
          workplaceService.publishActiveWorkplace(downloaded.workplaceId);
          toast.success(CLOUD_ACCOUNT_STRINGS.downloadSuccess);
          if (setupName) AppNavigation.finishSetupToDashboard();
          else AppNavigation.toDashboard();
        } else {
          toast.success(CLOUD_ACCOUNT_STRINGS.downloadSuccessWithAction(name), {
            action: {
              label: CLOUD_ACCOUNT_STRINGS.openWorkplace,
              onPress: () => {
                if (!workplace) return;
                void workplace
                  .setWorkplaceId(downloaded.workplaceId)
                  .then(() => {
                    if (preferences.device.activeWorkplaceId === downloaded.workplaceId) {
                      AppNavigation.toDashboard();
                    }
                  })
                  .catch(cause => toast.error(formatCloudAccountError(cause)));
              },
            },
          });
        }
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setBusyRow(null);
      }
    },
    [busyRow, localWorkplaces.length, refreshSnapshot, setupName, workplace],
  );

  const syncWorkplaceNow = useCallback(
    async (workplaceId: WorkplaceId) => {
      if (busyRow) return;
      setBusyRow({ id: workplaceId, action: 'sync' });
      setError(null);
      try {
        const result = await workplaceSyncWorker.syncNow(workplaceId);
        await refreshSnapshot();
        const notice = syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncSuccess);
        toast[notice.severity](notice.message);
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setBusyRow(null);
      }
    },
    [busyRow, refreshSnapshot],
  );

  const restoreCloudWorkplace = useCallback(
    async (workplaceId: WorkplaceId) => {
      if (busyRow) return;
      setBusyRow({ id: workplaceId, action: 'restore' });
      setError(null);
      try {
        await workplaceCloudDeletionService.restoreCloudWorkplace(workplaceId);
        await refreshSnapshot();
        toast.success(CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess);
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setBusyRow(null);
      }
    },
    [busyRow, refreshSnapshot],
  );

  const revokeDevice = useCallback(
    (device: EnrolledDevice) => {
      if (busyRow || device.isCurrentDevice) return;
      const displayName = device.deviceName || CLOUD_ACCOUNT_STRINGS.unknownDeviceName;
      confirm.show({
        title: CLOUD_ACCOUNT_STRINGS.revokeDeviceConfirmTitle,
        message: CLOUD_ACCOUNT_STRINGS.revokeDeviceConfirmMessage(displayName),
        confirmText: CLOUD_ACCOUNT_STRINGS.revokeDevice,
        destructive: true,
        onConfirm: () => {
          void (async () => {
            setBusyRow({ id: device.deviceId, action: 'revoke' });
            setError(null);
            try {
              await cloudAuthService.revokeDevice(device.deviceId, enrollment ?? undefined);
              await refreshSnapshot();
              toast.success(CLOUD_ACCOUNT_STRINGS.revokeDeviceSuccess);
            } catch (cause) {
              setError(formatCloudAccountError(cause));
            } finally {
              setBusyRow(null);
            }
          })();
        },
      });
    },
    [busyRow, enrollment, refreshSnapshot],
  );

  const openLocalWorkplace = useCallback(
    (item: UnifiedCloudWorkplace) => {
      if (!item.localWorkplaceId || !workplace) return;
      void workplace
        .setWorkplaceId(item.localWorkplaceId)
        .then(() => {
          if (preferences.device.activeWorkplaceId !== item.localWorkplaceId) return;
          if ((item.liveStatus?.totalIssueCount ?? 0) > 0) AppNavigation.toSyncConflicts();
          else AppNavigation.toWorkplaceManagement();
        })
        .catch(cause => toast.error(formatCloudAccountError(cause)));
    },
    [workplace],
  );

  const requestSignOut = useCallback(async () => {
    if (signOutLock.current || isSigningOut) return;
    signOutLock.current = true;
    setError(null);
    try {
      const summary = await cloudSignOutService.inspectPreSignOutState();
      setSignOutSummary(summary);
      setSignOutWarning(null);
      setSignOutSheetOpen(true);
    } catch (cause) {
      setError(formatCloudAccountError(cause));
    } finally {
      signOutLock.current = false;
    }
  }, [isSigningOut]);

  const closeSignOutSheet = useCallback(() => {
    if (isSyncingBeforeSignOut || isSigningOut) return;
    setSignOutSheetOpen(false);
    setSignOutWarning(null);
  }, [isSigningOut, isSyncingBeforeSignOut]);

  const syncBeforeSignOut = useCallback(async () => {
    if (signOutLock.current || isSyncingBeforeSignOut || isSigningOut) return;
    signOutLock.current = true;
    setIsSyncingBeforeSignOut(true);
    setSignOutWarning(null);
    try {
      const result = await cloudSignOutService.syncBeforeSignOut();
      await refreshSnapshot();
      setSignOutSummary(result.summary);
      const hasRemainingIssues =
        result.failedWorkplaceCount > 0 ||
        result.summary.pendingEditCount > 0 ||
        result.summary.pendingPublishCount > 0 ||
        result.summary.conflictCount > 0 ||
        result.summary.failedUploadCount > 0;
      if (hasRemainingIssues) {
        setSignOutWarning(
          result.errors[0]
            ? `${CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning} (${result.errors[0]})`
            : CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning,
        );
      } else {
        toast.success(CLOUD_ACCOUNT_STRINGS.signOutSyncCleanNotice);
      }
    } catch (cause) {
      const msg = formatCloudAccountError(cause);
      setSignOutWarning(msg);
      try {
        setSignOutSummary(await cloudSignOutService.inspectPreSignOutState());
      } catch {
        // Keep previous summary if inspection also fails.
      }
    } finally {
      signOutLock.current = false;
      setIsSyncingBeforeSignOut(false);
    }
  }, [isSigningOut, isSyncingBeforeSignOut, refreshSnapshot]);

  const confirmSignOut = useCallback(async () => {
    if (signOutLock.current || isSyncingBeforeSignOut || isSigningOut) return;
    signOutLock.current = true;
    setIsSigningOut(true);
    setError(null);
    const hadNoLocalOnly = (signOutSummary?.localOnlyWorkplaceCount ?? 0) === 0;
    if (hadNoLocalOnly) {
      analytics.track('factory_reset');
      appRestart?.beginReset();
    }
    try {
      const result = await cloudSignOutService.confirmSignOutAndReset();
      clearSnapshot();
      setSignOutSheetOpen(false);
      setSignOutSummary(null);
      setSignOutWarning(null);
      if (result.resetWarnings.length > 0) {
        toast.warning(CLOUD_ACCOUNT_STRINGS.resetCleanupWarning);
      } else {
        toast.success(CLOUD_ACCOUNT_STRINGS.signOutSuccess);
      }
      if (result.remainingLocalWorkplaceCount === 0) {
        appRestart?.requireRestart({ type: 'RESET' });
      }
    } catch (cause) {
      if (hadNoLocalOnly) appRestart?.cancelReset();
      setError(formatCloudAccountError(cause));
      setSignOutSheetOpen(false);
    } finally {
      signOutLock.current = false;
      setIsSigningOut(false);
    }
  }, [
    appRestart,
    clearSnapshot,
    isSigningOut,
    isSyncingBeforeSignOut,
    signOutSummary?.localOnlyWorkplaceCount,
  ]);

  const activeWorkplaceId = preferences.device.activeWorkplaceId;

  const unifiedWorkplaces = useMemo<UnifiedCloudWorkplace[]>(() => {
    const localCloudIds = new Set<string>();
    const items: UnifiedCloudWorkplace[] = [];

    for (const local of localWorkplaces) {
      if (local.cloudWorkplaceId) localCloudIds.add(local.cloudWorkplaceId);
      const liveStatus = globalSync.byWorkplace.get(local.workplaceId) ?? null;
      items.push({
        id: local.workplaceId,
        localWorkplaceId: local.workplaceId,
        cloudWorkplaceId: local.cloudWorkplaceId,
        name: local.name,
        icon: parseIconName(local.icon, Icon.Briefcase),
        defaultCurrencyCode: local.defaultCurrencyCode,
        isOnThisDevice: true,
        isActive: local.workplaceId === activeWorkplaceId,
        isSynced: Boolean(local.cloudWorkplaceId),
        localSummary: local,
        liveStatus,
      });
    }

    for (const cloud of workplaces) {
      if (localCloudIds.has(cloud.workplaceId)) continue;
      items.push({
        id: cloud.workplaceId,
        localWorkplaceId: null,
        cloudWorkplaceId: cloud.workplaceId,
        name: cloud.name,
        icon: Icon.Briefcase,
        defaultCurrencyCode: cloud.defaultCurrencyCode,
        isOnThisDevice: false,
        isActive: false,
        isSynced: true,
        localSummary: null,
        liveStatus: null,
      });
    }

    return items;
  }, [activeWorkplaceId, globalSync.byWorkplace, localWorkplaces, workplaces]);

  return {
    configured,
    authMode,
    setAuthMode,
    email,
    setEmail: updateEmail,
    password,
    setPassword: updatePassword,
    showPassword,
    toggleShowPassword,
    emailError,
    passwordError,
    session,
    enrollment,
    unifiedWorkplaces,
    pendingDeletionWorkplaces,
    devices,
    isLoading,
    isAuthSubmitting,
    isResettingPassword,
    busyRow,
    error,
    retry,
    submitAuth,
    requestPasswordReset,
    openPrivacyPolicy,
    openExportBackup,
    requestPublishWorkplace,
    publishTarget,
    closePublishSheet,
    confirmPublishWorkplace,
    downloadCloudWorkplace,
    syncWorkplaceNow,
    restoreCloudWorkplace,
    revokeDevice,
    openLocalWorkplace,
    requestSignOut,
    signOutSheetOpen,
    signOutSummary,
    signOutWarning,
    isSyncingBeforeSignOut,
    isSigningOut,
    closeSignOutSheet,
    syncBeforeSignOut,
    confirmSignOut,
  };
}

export type CloudAccountViewModel = ReturnType<typeof useCloudAccountViewModel>;
