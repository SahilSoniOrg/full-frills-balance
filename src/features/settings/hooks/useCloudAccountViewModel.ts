import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useCloudAuthentication } from '@/src/hooks/useCloudAuthentication';
import { refreshAccountDevices, useAccountDevices } from './useAccountDevices';
import { storage } from '@/src/data/storage/storage';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { clearSetupDraft, finishDeviceSetup } from '@/src/features/setup';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { useGlobalSyncStatus, type WorkplaceSyncStatusSummary } from '@/src/hooks/useSyncStatus';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { toast } from '@/src/services/feedback/alerts';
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
  type LocalWorkplaceSummary,
  type PendingDeletionWorkplace,
  type SignOutWorkSummary,
  type SyncErrorCode,
} from '@/src/services/sync';

type RowBusyAction = 'publish' | 'sync' | 'download' | 'restore';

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
  installation_revoked: CLOUD_ACCOUNT_STRINGS.installationRevokedError,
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
  workplaces: ActiveCloudWorkplace[];
  pendingDeletionWorkplaces: PendingDeletionWorkplace[];
  localWorkplaces: LocalWorkplaceSummary[];
  cloudError: string | null;
  cloudErrorRevoked: boolean;
}> {
  const localWorkplaces = await listLocalWorkplacesWithSyncState();
  if (!configured) {
    return {
      session: null,
      enrollment: null,
      workplaces: [],
      pendingDeletionWorkplaces: [],
      localWorkplaces,
      cloudError: null,
      cloudErrorRevoked: false,
    };
  }
  const session = await cloudAuthService.getSession();
  if (!session) {
    return {
      session: null,
      enrollment: null,
      workplaces: [],
      pendingDeletionWorkplaces: [],
      localWorkplaces,
      cloudError: null,
      cloudErrorRevoked: false,
    };
  }
  let enrollment: DeviceEnrollment | null = null;
  let cloudError: string | null = null;
  let cloudErrorRevoked = false;
  let cloudWorkplaces: (ActiveCloudWorkplace | PendingDeletionWorkplace)[] = [];
  try {
    enrollment = await cloudAuthService.resolveEnrollment();
    cloudWorkplaces = (await cloudAuthService.listCloudWorkplaces(enrollment)).workplaces;
    enrollment = await cloudAuthService.resolveEnrollment();
  } catch (cause) {
    cloudError = formatCloudAccountError(cause);
    cloudErrorRevoked = isSyncError(cause, 'installation_revoked');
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
    cloudError,
    cloudErrorRevoked,
  };
}

export function useCloudAccountViewModel() {
  const configured = isSupabaseConfigured();
  const { restore, publishWorkplaceId, signOutReview, code } = useLocalSearchParams<{
    code?: string;
    restore?: string;
    publishWorkplaceId?: string;
    signOutReview?: string;
  }>();
  const workplace = useOptionalWorkplace();
  const { userName, setUserName } = useProfilePrefs();
  const [profileName, setProfileName] = useState(() => {
    const name = userName.trim();
    return name === 'User' ? '' : name;
  });
  // The browser redirect remounts this screen before the OAuth exchange finishes.
  const returningFromOAuth = useRef(Boolean(code));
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
  const snapshotGeneration = useRef(0);
  const globalSync = useGlobalSyncStatus();
  const signOutLock = useRef(false);
  const handledPublishIntent = useRef(false);

  const [session, setSession] = useState<Session | null>(null);
  const [enrollment, setEnrollment] = useState<DeviceEnrollment | null>(null);
  const [workplaces, setWorkplaces] = useState<ActiveCloudWorkplace[]>([]);
  const [pendingDeletionWorkplaces, setPendingDeletionWorkplaces] = useState<
    PendingDeletionWorkplace[]
  >([]);
  const [localWorkplaces, setLocalWorkplaces] = useState<LocalWorkplaceSummary[]>([]);
  const deviceState = useAccountDevices();
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudErrorRevoked, setCloudErrorRevoked] = useState(false);

  const [isLoading, setIsLoading] = useState(configured);
  const [busyRow, setBusyRow] = useState<{ id: string; action: RowBusyAction } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Sheet states
  const [publishTarget, setPublishTarget] = useState<{
    workplaceId: WorkplaceId;
    name: string;
    accountId: string;
    accountName: string;
  } | null>(null);
  const [signOutSheetOpen, setSignOutSheetOpen] = useState(false);
  const [signOutSummary, setSignOutSummary] = useState<SignOutWorkSummary | null>(null);
  const [signOutWarning, setSignOutWarning] = useState<string | null>(null);
  const [isSyncingBeforeSignOut, setIsSyncingBeforeSignOut] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const applySnapshot = useCallback(
    (snapshot: Awaited<ReturnType<typeof loadCloudSnapshot>> & { profileUnavailable: boolean }) => {
      setProfileUnavailable(snapshot.profileUnavailable);
      setSession(snapshot.session);
      if (snapshot.session && returningFromOAuth.current) {
        returningFromOAuth.current = false;
        setPostAuthGuidance(true);
      }
      setEnrollment(snapshot.enrollment);
      setWorkplaces(snapshot.workplaces);
      setPendingDeletionWorkplaces(snapshot.pendingDeletionWorkplaces);
      setLocalWorkplaces(snapshot.localWorkplaces);
      setCloudError(snapshot.cloudError);
      setCloudErrorRevoked(snapshot.cloudErrorRevoked);
      if (
        snapshot.session &&
        !snapshot.cloudError &&
        publishWorkplaceId &&
        !handledPublishIntent.current
      ) {
        const target = snapshot.localWorkplaces.find(
          item => item.workplaceId === publishWorkplaceId,
        );
        if (target && !target.cloudWorkplaceId) {
          handledPublishIntent.current = true;
          setPostAuthGuidance(false);
          setPublishTarget({
            workplaceId: target.workplaceId,
            name: target.name,
            accountId: snapshot.session.user.id,
            accountName: snapshot.session.user.email ?? snapshot.session.user.id,
          });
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
    let active = true;
    // Mark a replacement snapshot as loading until its request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true);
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
    setCloudError(null);
    setCloudErrorRevoked(false);
    setProfileError(null);
  }, []);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    const unsubscribe = cloudAuthService.subscribeToAuthStateChange(nextSession => {
      if (!active) return;
      if (!nextSession) {
        clearSnapshot();
        setTimeout(() => {
          if (active)
            void refreshSnapshot().catch(cause => setError(formatCloudAccountError(cause)));
        }, 0);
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

  const auth = useCloudAuthentication({
    session,
    profileName,
    setProfileError,
    onAuthenticated: async next => {
      setSession(next);
      setPostAuthGuidance(true);
      await refreshSnapshot().catch(cause => setError(formatCloudAccountError(cause)));
    },
  });

  const remoteName =
    typeof session?.user.user_metadata?.display_name === 'string'
      ? session.user.user_metadata.display_name.trim()
      : '';
  const localName = userName.trim() === 'User' && remoteName !== 'User' ? '' : userName.trim();
  const resolutionKey = session ? `cloud_profile_name_resolved:${session.user.id}` : null;
  const [resolvedAccountId, setResolvedAccountId] = useState<string | null>(null);
  const resolved = Boolean(
    localName &&
    session &&
    (resolvedAccountId === session.user.id ||
      (resolutionKey && storage.getString(resolutionKey) === 'local')),
  );
  const profileChoice = Boolean(
    session &&
    !profileUnavailable &&
    !resolved &&
    (!remoteName || (localName && localName !== remoteName)),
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
        if ((await cloudAuthService.getSession())?.user.id !== accountId)
          throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
        snapshotGeneration.current++;
        setUserName(chosen);
        setProfileName(chosen);
        storage.set(`cloud_profile_name_resolved:${accountId}`, 'local');
        setResolvedAccountId(accountId);
      } catch (cause) {
        setProfileError(formatCloudAccountError(cause));
      } finally {
        setProfileBusy(false);
      }
    },
    [session, profileBusy, remoteName, localName, profileName, setUserName],
  );

  const openPrivacyPolicy = useCallback(() => {
    void Linking.openURL(AppConfig.links.privacyPolicyUrl);
  }, []);

  const openExportBackup = useCallback(() => {
    AppNavigation.toDataManagementSettings('data-export', 'sign-out-backup');
  }, []);

  const requestPublishWorkplace = useCallback(
    (workplaceId: WorkplaceId) => {
      const workplace = localWorkplaces.find(item => item.workplaceId === workplaceId);
      if (!workplace || !session) return;
      setError(null);
      setPublishTarget({
        workplaceId,
        name: workplace.name,
        accountId: session.user.id,
        accountName: session.user.email ?? session.user.id,
      });
    },
    [localWorkplaces, session],
  );

  const closePublishSheet = useCallback(() => {
    if (busyRow?.action === 'publish') return;
    setPublishTarget(null);
  }, [busyRow?.action]);

  const confirmPublishWorkplace = useCallback(async () => {
    if (!publishTarget || busyRow) return;
    const targetId = publishTarget.workplaceId;
    const accountId = publishTarget.accountId;
    setBusyRow({ id: targetId, action: 'publish' });
    setError(null);
    try {
      if (!accountId || (await cloudAuthService.getSession())?.user.id !== accountId) {
        throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
      }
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
        if (!session) throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
        await workplaceCloudDeletionService.restoreCloudWorkplace(workplaceId, {
          expectedAccountId: session.user.id,
        });
        await refreshSnapshot();
        toast.success(CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess);
      } catch (cause) {
        setError(formatCloudAccountError(cause));
      } finally {
        setBusyRow(null);
      }
    },
    [busyRow, refreshSnapshot, session],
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

  const handledSignOutReview = useRef(false);
  useEffect(() => {
    if (signOutReview === '1' && session && !handledSignOutReview.current) {
      handledSignOutReview.current = true;
      void requestSignOut();
    }
  }, [requestSignOut, session, signOutReview]);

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
        result.summary.failedUploadCount > 0 ||
        result.summary.pausedWorkplaceCount > 0 ||
        result.summary.syncErrors.length > 0;
      if (hasRemainingIssues) {
        setSignOutWarning(
          result.errors.length
            ? `${CLOUD_ACCOUNT_STRINGS.signOutSyncIncompleteWarning} (${result.errors.join('; ')})`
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
    if (signOutLock.current || isSyncingBeforeSignOut || isSigningOut || !signOutSummary) return;
    signOutLock.current = true;
    setIsSigningOut(true);
    setError(null);
    try {
      const result = await cloudSignOutService.confirmSignOutAndReset(signOutSummary);
      clearSnapshot();
      void refreshSnapshot().catch(cause => setError(formatCloudAccountError(cause)));
      setSignOutSheetOpen(false);
      setSignOutSummary(null);
      setSignOutWarning(null);
      if (result.remainingLocalWorkplaceCount === 0) clearSetupDraft();
      if (result.resetWarnings.length > 0) {
        toast.warning(CLOUD_ACCOUNT_STRINGS.resetCleanupWarning, { retainOnRemount: true });
      } else {
        toast.success(CLOUD_ACCOUNT_STRINGS.signOutSuccess, { retainOnRemount: true });
      }
    } catch (cause) {
      setSignOutWarning(formatCloudAccountError(cause));
    } finally {
      signOutLock.current = false;
      setIsSigningOut(false);
    }
  }, [clearSnapshot, isSigningOut, isSyncingBeforeSignOut, signOutSummary, refreshSnapshot]);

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
    ...auth,
    session,
    enrollment,
    unifiedWorkplaces,
    pendingDeletionWorkplaces,
    devices:
      deviceState.status === 'ready' && deviceState.accountId === session?.user.id
        ? deviceState.devices
        : [],
    cloudError,
    cloudErrorRevoked,
    devicesError: deviceState.status === 'error' ? CLOUD_ACCOUNT_STRINGS.error : null,
    retryDevices: refreshAccountDevices,
    userName: localName,
    remoteName,
    profileName,
    setProfileName,
    profileChoice,
    profileUnavailable,
    profileBusy,
    profileError,
    chooseProfileName,
    postAuthGuidance,
    dismissPostAuthGuidance,
    selectPostAuthWorkplace,
    isLoading,
    busyRow,
    error,
    retry,
    openPrivacyPolicy,
    openExportBackup,
    requestPublishWorkplace,
    publishTarget,
    closePublishSheet,
    confirmPublishWorkplace,
    downloadCloudWorkplace,
    syncWorkplaceNow,
    restoreCloudWorkplace,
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
