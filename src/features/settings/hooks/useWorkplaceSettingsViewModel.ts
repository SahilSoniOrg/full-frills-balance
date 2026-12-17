import { isSyncError } from '@/src/domain/sync/wire';
import { AppConfig } from '@/src/constants/app-config';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { syncOutcomeNotice } from '@/src/features/settings/utils/syncOutcomeNotice';
import { useCurrencies } from '@/src/hooks/use-currencies';
import { useStsPreferences } from '@/src/hooks/useStsPreferences';
import { useWorkplaceSyncStatus, type WorkplaceSyncHealth } from '@/src/hooks/useSyncStatus';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { analytics } from '@/src/services/analytics';
import { confirm, toast } from '@/src/services/feedback/alerts';
import { preferences } from '@/src/services/preferences';
import {
  cloudAuthService,
  isSupabaseConfigured,
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
  workplaceSyncWorker,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceRemovalImpact,
} from '@/src/services/sync';
import { workplaceService } from '@/src/services/WorkplaceService';
import { notifySettingsPatchFailure } from '@/src/utils/notifySettingsPatchFailure';
import { useFocusEffect } from 'expo-router';
import type { IconName } from '@/src/types/domainIcons';
import type { PlainCurrency, PlainWorkplace } from '@/src/types/plainDtos';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { Linking } from 'react-native';

export interface WorkplaceSettingsViewModel {
  activeWorkplace: PlainWorkplace;
  workplaceCurrency: string;
  currencies: PlainCurrency[];
  onUpdateCurrency: (code: string) => Promise<void>;
  safeToSpendDays: number;
  setSafeToSpendDays: (days: number) => void;
  autoSettlePeopleBalances: boolean;
  setAutoSettlePeopleBalances: (enabled: boolean) => void;
  isCloudConfigured: boolean;
  isCloudSignedIn: boolean;
  isWorkplaceSynced: boolean;
  syncStatusReady: boolean;
  syncHealth?: WorkplaceSyncHealth;
  syncMode: SyncMode;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  openConflictCount: number;
  pendingEditCount: number;
  isSyncing: boolean;
  isRestoringCloud: boolean;
  isPublishing: boolean;
  publishSheetVisible: boolean;
  cloudAccountName: string;
  cloudDeleteImpact: WorkplaceRemovalImpact | null;
  onRequestEnableCloudSync: () => void;
  onConfirmEnableCloudSync: () => Promise<void>;
  onClosePublishSheet: () => void;
  onOpenPrivacyPolicy: () => void;
  onChangeSyncMode: (mode: SyncMode) => Promise<void>;
  onRetrySync: () => Promise<void>;
  onRestoreCloudWorkplace: () => Promise<void>;
  onReviewSyncConflicts: () => void;
  updateWorkplaceDetails: (name: string, icon: IconName) => Promise<boolean>;
  deleteWorkplace: () => void;
  removeFromThisDevice: () => void;
  requestCloudDeletionReview: () => Promise<void>;
  onConfirmCloudDeletion: () => Promise<void>;
  onCloseCloudDeletionSheet: () => void;
  deletingWorkplaceId: string | null;
}

export function useWorkplaceSettingsViewModel(): WorkplaceSettingsViewModel {
  const {
    workplaceId: activeWorkplaceId,
    defaultCurrencyCode: workplaceCurrency,
    deleteWorkplace: deleteActiveWorkplace,
    activeWorkplace,
  } = useWorkplace();
  const { currencies } = useCurrencies();
  const { safeToSpendDays, setSafeToSpendDays: setStsSafeToSpendDays } = useStsPreferences();
  const syncStatus = useWorkplaceSyncStatus(activeWorkplace.id);
  const isCloudConfigured = isSupabaseConfigured();

  const autoSettlePeopleBalances = useSyncExternalStore(
    onChange => {
      const subscription = preferences.workplace
        .observe(activeWorkplaceId, 'autoSettlePeopleBalances')
        .subscribe(onChange);
      return () => subscription.unsubscribe();
    },
    () => preferences.workplace.getSnapshot(activeWorkplaceId).autoSettlePeopleBalances ?? false,
  );

  const [isCloudSignedIn, setIsCloudSignedIn] = useState(false);
  const [cloudAccount, setCloudAccount] = useState<{ id: string; name: string } | null>(null);
  const [deletingWorkplaceId, setDeletingWorkplaceId] = useState<string | null>(null);
  const [isActionSyncing, setIsActionSyncing] = useState(false);
  const [isRestoringCloud, setIsRestoringCloud] = useState(false);
  const [publishSheetVisible, setPublishSheetVisible] = useState(false);
  const [publishAccount, setPublishAccount] = useState<{ id: string; name: string } | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);
  const [cloudDeleteImpact, setCloudDeleteImpact] = useState<WorkplaceRemovalImpact | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!isCloudConfigured) return;
      let active = true;
      void cloudAuthService
        .getSession()
        .then(session => {
          if (active) {
            setIsCloudSignedIn(Boolean(session));
            setCloudAccount(
              session ? { id: session.user.id, name: session.user.email ?? session.user.id } : null,
            );
          }
        })
        .catch(() => {
          if (active) {
            setIsCloudSignedIn(false);
            setCloudAccount(null);
          }
        });
      return () => {
        active = false;
      };
    }, [isCloudConfigured]),
  );

  const runSyncAction = useCallback(
    async (setBusy: (busy: boolean) => void, task: () => Promise<void>) => {
      setBusy(true);
      try {
        await task();
      } catch (cause) {
        toast.error(
          isSyncError(cause, 'installation_revoked')
            ? CLOUD_ACCOUNT_STRINGS.installationRevokedError
            : cause instanceof Error
              ? cause.message
              : CLOUD_ACCOUNT_STRINGS.error,
        );
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const onRequestEnableCloudSync = useCallback(() => {
    if (!syncStatus || syncStatus.isSynced) return;
    if (!isCloudSignedIn) {
      AppNavigation.toCloudAccount({ publishWorkplaceId: activeWorkplace.id });
      return;
    }
    if (!cloudAccount) return;
    setPublishAccount(cloudAccount);
    setPublishSheetVisible(true);
  }, [activeWorkplace.id, cloudAccount, isCloudSignedIn, syncStatus]);

  const onClosePublishSheet = useCallback(() => {
    if (isPublishing) return;
    setPublishSheetVisible(false);
  }, [isPublishing]);

  const onOpenPrivacyPolicy = useCallback(() => {
    void Linking.openURL(AppConfig.links.privacyPolicyUrl);
  }, []);

  const onConfirmEnableCloudSync = useCallback(async () => {
    if (isPublishing || !syncStatus || syncStatus.isSynced) return;
    setIsPublishing(true);
    try {
      if (!publishAccount || (await cloudAuthService.getSession())?.user.id !== publishAccount.id) {
        throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
      }
      await workplaceSnapshotSyncService.publishLocalWorkplace(activeWorkplace.id, {
        disclosureAccepted: true,
      });
      setPublishSheetVisible(false);
      toast.success(CLOUD_ACCOUNT_STRINGS.publishSuccess);
    } catch (cause) {
      toast.error(
        isSyncError(cause, 'installation_revoked')
          ? CLOUD_ACCOUNT_STRINGS.installationRevokedError
          : cause instanceof Error
            ? cause.message
            : CLOUD_ACCOUNT_STRINGS.error,
      );
      setPublishSheetVisible(false);
    } finally {
      setIsPublishing(false);
    }
  }, [activeWorkplace.id, publishAccount, isPublishing, syncStatus]);

  const onChangeSyncMode = useCallback(
    (mode: SyncMode) =>
      runSyncAction(setIsActionSyncing, async () => {
        const result = await workplaceSyncWorker.setSyncMode(activeWorkplace.id, mode);
        if (mode === 'off' && result.skippedReason !== 'installation_revoked') {
          toast.info(CLOUD_ACCOUNT_STRINGS.syncPausedNotice);
        } else {
          const notice = syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncResumedNotice);
          toast[notice.severity](notice.message);
        }
      }),
    [activeWorkplace.id, cloudAccount, runSyncAction],
  );

  const onRetrySync = useCallback(
    () =>
      runSyncAction(setIsActionSyncing, async () => {
        const result = await workplaceSyncWorker.syncNow(activeWorkplace.id);
        const notice = syncOutcomeNotice(result, CLOUD_ACCOUNT_STRINGS.syncSuccess);
        toast[notice.severity](notice.message);
      }),
    [activeWorkplace.id, runSyncAction],
  );

  const onRestoreCloudWorkplace = useCallback(
    () =>
      runSyncAction(setIsRestoringCloud, async () => {
        if (!cloudAccount) throw new Error(CLOUD_ACCOUNT_STRINGS.profileAccountChanged);
        await workplaceCloudDeletionService.restoreCloudWorkplace(activeWorkplace.id, {
          expectedAccountId: cloudAccount.id,
        });
        toast.success(CLOUD_ACCOUNT_STRINGS.restoreCloudSuccess);
      }),
    [activeWorkplace.id, runSyncAction],
  );

  const onReviewSyncConflicts = useCallback(() => {
    AppNavigation.toSyncConflicts();
  }, []);

  const onUpdateCurrency = useCallback(
    async (code: string) => {
      await workplaceService.updateWorkplace(activeWorkplaceId, { defaultCurrencyCode: code });
      analytics.trackFeatureUsage('settings', 'change_currency', { currency_code: code });
    },
    [activeWorkplaceId],
  );

  const setSafeToSpendDays = useCallback(
    (value: number) => {
      setStsSafeToSpendDays(value);
      analytics.trackFeatureUsage('settings', 'change_safe_to_spend_days', { days: value });
    },
    [setStsSafeToSpendDays],
  );

  const setAutoSettlePeopleBalances = useCallback(
    (enabled: boolean) => {
      void workplaceService
        .patchSettings(activeWorkplaceId, {
          autoSettlePeopleBalances: enabled,
        })
        .catch(() => {
          notifySettingsPatchFailure(
            AppConfig.strings.audit.entityLabels.workplace_settings.toLowerCase(),
          );
        });
    },
    [activeWorkplaceId],
  );

  const updateWorkplaceDetails = useCallback(
    async (name: string, icon: IconName) => {
      try {
        await workplaceService.updateWorkplace(activeWorkplaceId, { name, icon });
        analytics.trackFeatureUsage('settings', 'update_workplace_icon', { icon });
        return true;
      } catch {
        notifySettingsPatchFailure(AppConfig.strings.audit.entityLabels.workplace.toLowerCase());
        return false;
      }
    },
    [activeWorkplaceId],
  );

  const deleteWorkplace = useCallback(async () => {
    let isLast = false;
    const spaceEntity = AppConfig.strings.audit.entityLabels.workplace;
    const spaceLower = spaceEntity.toLowerCase();
    try {
      const workplaces = await workplaceService.getAllWorkplaces();
      if (!workplaces.some(workplace => workplace.id === activeWorkplace.id)) {
        toast.error(`This ${spaceLower} could not be found. Please try again.`);
        return;
      }
      isLast = workplaces.length === 1;
    } catch {
      toast.error(`${AppConfig.strings.settings.workplacePicker.loadError}. Please try again.`);
      return;
    }
    confirm.show({
      title: AppConfig.strings.settings.workplaceManagement.deleteTitle,
      message: AppConfig.strings.settings.workplaceManagement.deleteMessage(
        activeWorkplace.name,
        isLast,
      ),
      confirmText: AppConfig.strings.settings.workplaceManagement.deleteConfirm,
      destructive: true,
      requiredConfirmationValue: activeWorkplace.name,
      onConfirm: async () => {
        setDeletingWorkplaceId(activeWorkplace.id);
        try {
          const result = await deleteActiveWorkplace(activeWorkplace.id);
          if (result.status === 'committed_with_warnings') {
            toast.warning(`${spaceEntity} deleted, but some follow-up steps had problems.`, {
              retainOnRemount: isLast,
            });
          } else {
            toast.success(`${spaceEntity} deleted.`, { retainOnRemount: isLast });
          }
        } catch {
          toast.error(
            `Could not confirm whether the ${spaceLower} was deleted. Check your spaces.`,
            { retainOnRemount: isLast },
          );
        } finally {
          setDeletingWorkplaceId(null);
        }
      },
    });
  }, [activeWorkplace, deleteActiveWorkplace]);

  const removeFromThisDevice = useCallback(async () => {
    let isLast = false;
    let impact: WorkplaceRemovalImpact;
    const spaceLower = AppConfig.strings.audit.entityLabels.workplace.toLowerCase();
    try {
      const workplaces = await workplaceService.getAllWorkplaces();
      if (!workplaces.some(workplace => workplace.id === activeWorkplace.id)) {
        toast.error(`This ${spaceLower} could not be found. Please try again.`);
        return;
      }
      isLast = workplaces.length === 1;
      impact = await workplaceCloudDeletionService.inspectRemovalImpact(activeWorkplace.id);
    } catch {
      toast.error(`${AppConfig.strings.settings.workplacePicker.loadError}. Please try again.`);
      return;
    }
    confirm.show({
      title: CLOUD_ACCOUNT_STRINGS.removeFromDeviceConfirmTitle,
      message:
        CLOUD_ACCOUNT_STRINGS.removeFromDeviceConfirmMessage(activeWorkplace.name, isLast) +
        (impact.pendingEditCount || impact.conflictCount
          ? `\n\n${CLOUD_ACCOUNT_STRINGS.removeFromDeviceUnsyncedWarning(impact.pendingEditCount, impact.conflictCount)}`
          : ''),
      confirmText: CLOUD_ACCOUNT_STRINGS.removeFromDeviceConfirmButton,
      destructive: true,
      requiredConfirmationValue: activeWorkplace.name,
      onConfirm: async () => {
        setDeletingWorkplaceId(activeWorkplace.id);
        try {
          const result = await workplaceCloudDeletionService.removeFromThisDevice(
            activeWorkplace.id,
            { deleteLocalWorkplace: deleteActiveWorkplace, reviewedImpact: impact },
          );
          if (result.status === 'committed_with_warnings') {
            toast.warning(CLOUD_ACCOUNT_STRINGS.removeFromDeviceWarning, {
              retainOnRemount: isLast,
            });
          } else {
            toast.success(CLOUD_ACCOUNT_STRINGS.removeFromDeviceSuccess, {
              retainOnRemount: isLast,
            });
          }
        } catch (cause) {
          toast.error(
            cause instanceof Error
              ? cause.message
              : CLOUD_ACCOUNT_STRINGS.removeFromDeviceError(spaceLower),
            {
              retainOnRemount: isLast,
            },
          );
        } finally {
          setDeletingWorkplaceId(null);
        }
      },
    });
  }, [activeWorkplace, deleteActiveWorkplace]);

  const requestCloudDeletionReview = useCallback(async () => {
    try {
      const impact = await workplaceCloudDeletionService.inspectRemovalImpact(activeWorkplace.id);
      setCloudDeleteImpact(impact);
    } catch (cause) {
      toast.error(
        isSyncError(cause, 'installation_revoked')
          ? CLOUD_ACCOUNT_STRINGS.installationRevokedError
          : cause instanceof Error
            ? cause.message
            : CLOUD_ACCOUNT_STRINGS.error,
      );
    }
  }, [activeWorkplace.id]);

  const onCloseCloudDeletionSheet = useCallback(() => {
    if (deletingWorkplaceId !== null) return;
    setCloudDeleteImpact(null);
  }, [deletingWorkplaceId]);

  const onConfirmCloudDeletion = useCallback(async () => {
    if (deletingWorkplaceId !== null || !cloudDeleteImpact) return;
    setDeletingWorkplaceId(activeWorkplace.id);
    try {
      const { cloudDeletion } = await workplaceCloudDeletionService.deleteFromCloudAndThisDevice(
        activeWorkplace.id,
        { deleteLocalWorkplace: deleteActiveWorkplace, reviewedImpact: cloudDeleteImpact },
      );
      setCloudDeleteImpact(null);
      toast.success(
        CLOUD_ACCOUNT_STRINGS.cloudDeleteSuccess(
          new Date(cloudDeletion.deletionExpiresAt).toLocaleDateString(),
        ),
      );
    } catch (cause) {
      toast.error(
        isSyncError(cause, 'installation_revoked')
          ? CLOUD_ACCOUNT_STRINGS.installationRevokedError
          : cause instanceof Error
            ? cause.message
            : CLOUD_ACCOUNT_STRINGS.error,
      );
      setCloudDeleteImpact(null);
    } finally {
      setDeletingWorkplaceId(null);
    }
  }, [activeWorkplace.id, cloudDeleteImpact, deleteActiveWorkplace, deletingWorkplaceId]);

  return {
    activeWorkplace,
    workplaceCurrency,
    currencies,
    onUpdateCurrency,
    safeToSpendDays,
    setSafeToSpendDays,
    autoSettlePeopleBalances,
    setAutoSettlePeopleBalances,
    isCloudConfigured,
    isCloudSignedIn,
    isWorkplaceSynced: syncStatus?.isSynced ?? false,
    syncStatusReady: syncStatus !== null,
    syncHealth: syncStatus?.health,
    syncMode: syncStatus?.syncMode ?? 'off',
    lastSyncedAt: syncStatus?.lastSyncedAt ?? null,
    lastSyncError: syncStatus?.lastSyncError ?? null,
    syncPausedReason: syncStatus?.syncPausedReason ?? null,
    cloudDeletionExpiresAt: syncStatus?.cloudDeletionExpiresAt ?? null,
    openConflictCount: syncStatus?.totalIssueCount ?? 0,
    pendingEditCount: syncStatus?.pendingEditCount ?? 0,
    isSyncing: isActionSyncing || Boolean(syncStatus?.isSyncing),
    isRestoringCloud,
    isPublishing,
    publishSheetVisible,
    cloudAccountName: publishAccount?.name ?? '',
    cloudDeleteImpact,
    onRequestEnableCloudSync,
    onConfirmEnableCloudSync,
    onClosePublishSheet,
    onOpenPrivacyPolicy,
    onChangeSyncMode,
    onRetrySync,
    onRestoreCloudWorkplace,
    onReviewSyncConflicts,
    updateWorkplaceDetails,
    deleteWorkplace,
    deletingWorkplaceId,
    removeFromThisDevice,
    requestCloudDeletionReview,
    onConfirmCloudDeletion,
    onCloseCloudDeletionSheet,
  };
}
