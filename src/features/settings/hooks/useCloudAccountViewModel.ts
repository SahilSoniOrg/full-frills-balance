import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { CloudAuthMode } from '@/src/components/settings/CloudAuthCard';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { clearSetupDraft, finishDeviceSetup } from '@/src/features/setup';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { storage } from '@/src/data/storage/storage';
import { useGlobalSyncStatus, type WorkplaceSyncStatusSummary } from '@/src/hooks/useSyncStatus';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import { Icon, parseIconName, type IconName } from '@/src/types/domainIcons';
import type { Session } from '@supabase/supabase-js';
import type { WorkplaceId } from '@/src/types/ids';
import type { CloudOAuthProvider } from '@/src/services/sync/CloudAuthService';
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
  cloudError: string | null;
  devicesError: string | null;
}> {
  if (!configured) {
    return {
      session: null,
      enrollment: null,
      workplaces: [],
      pendingDeletionWorkplaces: [],
      localWorkplaces: [],
      devices: [],
      cloudError: null,
      devicesError: null,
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
      cloudError: null,
      devicesError: null,
    };
  }
  let enrollment: DeviceEnrollment | null = null;
  let cloudError: string | null = null;
  let devicesError: string | null = null;
  let cloudWorkplaces: (ActiveCloudWorkplace | PendingDeletionWorkplace)[] = [];
  let localWorkplaces: LocalWorkplaceSummary[] = [];
  let devices: EnrolledDevice[] = [];
  try {
    localWorkplaces = await listLocalWorkplacesWithSyncState();
    enrollment = await cloudAuthService.resolveEnrollment();
    const [cloudResult, deviceResult] = await Promise.allSettled([
      cloudAuthService.listCloudWorkplaces(enrollment),
      cloudAuthService.listEnrolledDevices(enrollment),
    ]);
    if (cloudResult.status === 'fulfilled') cloudWorkplaces = cloudResult.value.workplaces;
    else cloudError = formatCloudAccountError(cloudResult.reason);
    if (deviceResult.status === 'fulfilled') devices = deviceResult.value;
    else devicesError = formatCloudAccountError(deviceResult.reason);
  } catch (cause) {
    cloudError = formatCloudAccountError(cause);
    devicesError = formatCloudAccountError(cause);
  }
  const workplaces: ActiveCloudWorkplace[] = [];
  const pendingDeletionWorkplaces: PendingDeletionWorkplace[] = [];
  for (const item of cloudWorkplaces) {
    if (item.lifecycleStatus === 'active') workplaces.push(item);
    else pendingDeletionWorkplaces.push(item);
  }
  return {
    session,
    enrollment,
    workplaces,
    pendingDeletionWorkplaces,
    localWorkplaces,
    devices,
    cloudError,
    devicesError,
  };
}

export function useCloudAccountViewModel() {
  const configured = isSupabaseConfigured();
  const { restore, publishWorkplaceId } = useLocalSearchParams<{
    restore?: string;
    publishWorkplaceId?: string;
  }>();
  const workplace = useOptionalWorkplace();
  const { userName, setUserName } = useProfilePrefs();
  const [profileName, setProfileName] = useState(() => {
    const name = userName.trim();
    return name === 'User' ? '' : name;
  });
  const [postAuthGuidance, setPostAuthGuidance] = useState(false);
  const dismissPostAuthGuidance = useCallback(() => setPostAuthGuidance(false), []);
  const previousProfileName = useRef(userName.trim());
  useEffect(() => {
    const name = userName.trim();
    const previous = previousProfileName.current;
    previousProfileName.current = name;
    setProfileName(current =>
      !current || current === previous ? (name === 'User' ? '' : name) : current,
    );
  }, [userName]);
  const [profileUnavailable, setProfileUnavailable] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [confirmationPending, setConfirmationPending] = useState(
    () => storage.getString('cloud_confirmation_pending') === '1',
  );
  const snapshotGeneration = useRef(0);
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
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [devicesError, setDevicesError] = useState<string | null>(null);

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
    (snapshot: Awaited<ReturnType<typeof loadCloudSnapshot>> & { profileUnavailable: boolean }) => {
      if (snapshot.session) {
        storage.remove('cloud_confirmation_pending');
        setConfirmationPending(false);
      }
      setProfileUnavailable(snapshot.profileUnavailable);
      setSession(snapshot.session);
      setEnrollment(snapshot.enrollment);
      setWorkplaces(snapshot.workplaces);
      setPendingDeletionWorkplaces(snapshot.pendingDeletionWorkplaces);
      setLocalWorkplaces(snapshot.localWorkplaces);
      setDevices(snapshot.devices);
      setCloudError(snapshot.cloudError);
      setDevicesError(snapshot.devicesError);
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

  const readSnapshot = useCallback(async () => {
    const generation = ++snapshotGeneration.current;
    const snapshot = await loadCloudSnapshot(configured);
    let unavailable = false;
    if (snapshot.session) {
      try {
        const user = await cloudAuthService.getProfileUser(snapshot.session);
        snapshot.session = { ...snapshot.session, user };
      } catch {
        unavailable = true;
      }
    }
    if (generation !== snapshotGeneration.current) return;
    const current = configured ? await cloudAuthService.getSession() : null;
    if (generation !== snapshotGeneration.current || current?.user.id !== snapshot.session?.user.id)
      return;
    return { ...snapshot, profileUnavailable: unavailable };
  }, [configured]);

  const refreshSnapshot = useCallback(async () => {
    const snapshot = await readSnapshot();
    if (snapshot) applySnapshot(snapshot);
  }, [applySnapshot, readSnapshot]);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    void readSnapshot()
      .then(snapshot => {
        if (active && snapshot) applySnapshot(snapshot);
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
  }, [configured, readSnapshot, applySnapshot]);

  const clearSnapshot = useCallback(() => {
    snapshotGeneration.current++;
    setSession(null);
    setPostAuthGuidance(false);
    setProfileUnavailable(false);
    setEnrollment(null);
    setWorkplaces([]);
    setPendingDeletionWorkplaces([]);
    setLocalWorkplaces([]);
    setDevices([]);
    setCloudError(null);
    setDevicesError(null);
    setProfileError(null);
  }, []);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    const unsubscribe = cloudAuthService.subscribeToAuthStateChange(nextSession => {
      if (!active) return;
      if (!nextSession) {
        clearSnapshot();
        return;
      }
      setIsLoading(true);
      setSession(nextSession);
      setError(null);
      setTimeout(() => {
        if (!active) return;
        void refreshSnapshot()
          .catch(cause => setError(formatCloudAccountError(cause)))
          .finally(() => {
            if (active) setIsLoading(false);
          });
      }, 0);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [clearSnapshot, configured, refreshSnapshot]);

  const retry = useCallback(() => {
    setIsLoading(true);
    setError(null);
    void refreshSnapshot()
      .catch(cause => setError(formatCloudAccountError(cause)))
      .finally(() => setIsLoading(false));
  }, [refreshSnapshot]);

  const retryDevices = useCallback(async () => {
    const accountId = session?.user.id;
    if (!accountId) return;
    try {
      const result = await cloudAuthService.listEnrolledDevices();
      if ((await cloudAuthService.getSession())?.user.id !== accountId) return;
      setDevices(result);
      setDevicesError(null);
    } catch (cause) {
      setDevicesError(formatCloudAccountError(cause));
    }
  }, [session?.user.id]);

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
    const name = profileName.trim();
    if (authMode === 'signUp' && !name) {
      setProfileError(CLOUD_ACCOUNT_STRINGS.profileNameRequired);
      return;
    }
    setIsAuthSubmitting(true);
    setError(null);
    setProfileError(null);
    try {
      const result =
        authMode === 'signIn'
          ? await cloudAuthService.signInWithEmail({ email: email.trim(), password })
          : await cloudAuthService.signUpWithEmail({
              email: email.trim(),
              password,
              displayName: name,
            });
      setPassword('');
      const currentSession = await cloudAuthService.getSession();
      if (currentSession?.user.id !== result.session?.user.id)
        throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
      if (authMode === 'signUp' && result.user) setUserName(name);
      if (authMode === 'signUp' && result.user && !result.session) {
        storage.set('cloud_confirmation_pending', '1');
        setConfirmationPending(true);
      }
      if (result.session) {
        storage.remove('cloud_confirmation_pending');
        setConfirmationPending(false);
        setSession(result.session);
        setPostAuthGuidance(true);
        await refreshSnapshot();
      }
    } catch (cause) {
      setError(formatCloudAccountError(cause));
    } finally {
      setIsAuthSubmitting(false);
    }
  }, [
    authMode,
    email,
    isAuthSubmitting,
    password,
    profileName,
    refreshSnapshot,
    setUserName,
    validateAuthFields,
  ]);

  const submitOAuth = useCallback(
    async (provider: CloudOAuthProvider) => {
      if (isAuthSubmitting) return;
      setIsAuthSubmitting(true);
      setError(null);
      setProfileError(null);
      try {
        const result = await cloudAuthService.signInWithOAuth(provider);
        if (!result) return;
        if ((await cloudAuthService.getSession())?.user.id !== result.user.id)
          throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
        setSession(result);
        setPostAuthGuidance(true);
        await refreshSnapshot();
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setIsAuthSubmitting(false);
      }
    },
    [isAuthSubmitting, refreshSnapshot],
  );

  const remoteName =
    typeof session?.user.user_metadata?.display_name === 'string'
      ? session.user.user_metadata.display_name.trim()
      : '';
  const localName = userName.trim() === 'User' && remoteName !== 'User' ? '' : userName.trim();
  const profileChoice = Boolean(
    session && !profileUnavailable && (!remoteName || (localName && localName !== remoteName)),
  );

  useEffect(() => {
    if (!session || profileUnavailable || !remoteName || localName) return;
    const accountId = session.user.id;
    let active = true;
    void cloudAuthService
      .getSession()
      .then(current => {
        if (
          active &&
          current?.user.id === accountId &&
          (!(preferences.userName ?? '').trim() || preferences.userName?.trim() === 'User')
        )
          setUserName(remoteName);
      })
      .catch(cause => {
        if (active) setProfileError(formatCloudAccountError(cause));
      });
    return () => {
      active = false;
    };
  }, [session, profileUnavailable, remoteName, localName, setUserName]);

  const chooseProfileName = useCallback(
    async (choice: 'device' | 'account' | 'entered') => {
      if (!session || profileBusy) return;
      const accountId = session.user.id;
      const chosen =
        choice === 'account' ? remoteName : choice === 'device' ? localName : profileName.trim();
      if (!chosen) {
        setProfileError(CLOUD_ACCOUNT_STRINGS.profileNameRequired);
        return;
      }
      setProfileBusy(true);
      setProfileError(null);
      try {
        if (choice !== 'account' && chosen !== remoteName)
          await cloudAuthService.updateDisplayName(accountId, chosen);
        if ((await cloudAuthService.getSession())?.user.id !== accountId)
          throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
        snapshotGeneration.current++;
        setUserName(chosen);
        setProfileName(chosen);
        setSession(current =>
          current?.user.id === accountId
            ? {
                ...current,
                user: {
                  ...current.user,
                  user_metadata: { ...current.user.user_metadata, display_name: chosen },
                },
              }
            : current,
        );
      } catch (cause) {
        setProfileError(formatCloudAccountError(cause));
      } finally {
        setProfileBusy(false);
      }
    },
    [session, profileBusy, remoteName, localName, profileName, setUserName],
  );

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
    AppNavigation.toDataManagementSettings('data-export', 'sign-out-backup');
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
    async (workplaceId: WorkplaceId, name: string, openAfterDownload = false) => {
      if (busyRow) return;
      const hadNoLocalWorkplaces = localWorkplaces.length === 0;
      const isSetupRestore = hadNoLocalWorkplaces && restore === '1';
      if (isSetupRestore && profileUnavailable) {
        setError(CLOUD_ACCOUNT_STRINGS.profileStatusFailed);
        return;
      }
      if (isSetupRestore && (!localName || profileChoice)) {
        setError(CLOUD_ACCOUNT_STRINGS.setupNameRequired);
        return;
      }
      setBusyRow({ id: workplaceId, action: 'download' });
      setError(null);
      try {
        const downloaded = await workplaceSnapshotSyncService.downloadCloudWorkplace(workplaceId, {
          activate: hadNoLocalWorkplaces && !isSetupRestore,
        });
        if (isSetupRestore) {
          const trimmedSetupName = localName;
          if (!trimmedSetupName) throw new Error('Display name is required');
          finishDeviceSetup({ displayName: { value: trimmedSetupName, source: 'user_entered' } });
          clearSetupDraft();
        }
        if (!isSetupRestore) await refreshSnapshot();
        if (hadNoLocalWorkplaces) {
          workplaceService.publishActiveWorkplace(downloaded.workplaceId);
          toast.success(CLOUD_ACCOUNT_STRINGS.downloadSuccess);
          if (isSetupRestore) AppNavigation.finishSetupToDashboard();
          else AppNavigation.toDashboard();
        } else if (openAfterDownload && workplace) {
          await workplace.setWorkplaceId(downloaded.workplaceId);
          if (preferences.device.activeWorkplaceId === downloaded.workplaceId)
            AppNavigation.toDashboard();
          toast.success(CLOUD_ACCOUNT_STRINGS.downloadSuccess);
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
    [
      busyRow,
      localWorkplaces.length,
      refreshSnapshot,
      restore,
      localName,
      profileChoice,
      profileUnavailable,
      workplace,
    ],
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

  const selectPostAuthWorkplace = useCallback(
    (item: UnifiedCloudWorkplace) => {
      if (!item.isOnThisDevice && item.cloudWorkplaceId) {
        void downloadCloudWorkplace(item.cloudWorkplaceId as WorkplaceId, item.name, true);
      } else if (item.isOnThisDevice && !item.isSynced && item.localWorkplaceId) {
        requestPublishWorkplace(item.localWorkplaceId);
      } else if (item.isOnThisDevice && item.isSynced) {
        openLocalWorkplace(item);
      }
    },
    [downloadCloudWorkplace, requestPublishWorkplace, openLocalWorkplace],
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
    try {
      const result = await cloudSignOutService.confirmSignOutAndReset();
      clearSnapshot();
      setSignOutSheetOpen(false);
      setSignOutSummary(null);
      setSignOutWarning(null);
      if (result.remainingLocalWorkplaceCount === 0) clearSetupDraft();
      if (result.resetWarnings.length > 0) {
        toast.warning(CLOUD_ACCOUNT_STRINGS.resetCleanupWarning);
      } else {
        toast.success(CLOUD_ACCOUNT_STRINGS.signOutSuccess, { retainOnRemount: true });
      }
    } catch (cause) {
      setSignOutWarning(formatCloudAccountError(cause));
    } finally {
      signOutLock.current = false;
      setIsSigningOut(false);
    }
  }, [clearSnapshot, isSigningOut, isSyncingBeforeSignOut]);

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
    cloudError,
    devicesError,
    retryDevices,
    userName: localName,
    remoteName,
    profileName,
    setProfileName,
    profileChoice,
    profileUnavailable,
    profileBusy,
    profileError,
    chooseProfileName,
    confirmationPending,
    postAuthGuidance,
    dismissPostAuthGuidance,
    selectPostAuthWorkplace,
    isLoading,
    isAuthSubmitting,
    isResettingPassword,
    busyRow,
    error,
    retry,
    submitAuth,
    submitOAuth,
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
