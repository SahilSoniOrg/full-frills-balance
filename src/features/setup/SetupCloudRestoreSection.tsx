import { AppConfig } from '@/src/constants/app-config';
import { useCloudAuthentication } from '@/src/hooks/useCloudAuthentication';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  AppButton,
  AppText,
  ErrorStateView,
  ListGroup,
  ListRow,
  LoadingView,
} from '@/src/components/core';
import { recoverySetupCopy } from '@/src/constants/copy/domains/recoverySetup';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import { CloudAuthCard } from '@/src/components/settings/CloudAuthCard';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { preferences } from '@/src/services/preferences';
import { workplaceService } from '@/src/services/WorkplaceService';
import {
  cloudAuthService,
  listLocalWorkplacesWithSyncState,
  workplaceCloudDeletionService,
  workplaceSnapshotSyncService,
  type ActiveCloudWorkplace,
  type PendingDeletionWorkplace,
} from '@/src/services/sync';
import { isSyncError } from '@/src/domain/sync/wire';
import { clearSetupDraft } from './SetupDraftStore';
import { finishDeviceSetup } from './setupFinishers';

type RestoreRetryTarget =
  | { kind: 'load' }
  | { kind: 'sync'; space: ActiveCloudWorkplace; session: Session }
  | { kind: 'restore_pending'; space: PendingDeletionWorkplace; session: Session };

type SetupCloudRestorePhase =
  | { kind: 'signed_out' }
  | { kind: 'checking_session' }
  | { kind: 'loading_spaces' }
  | {
      kind: 'no_spaces';
      pending: PendingDeletionWorkplace[];
      alreadyOnDeviceCount: number;
      session: Session;
    }
  | {
      kind: 'selecting_space';
      spaces: ActiveCloudWorkplace[];
      pending: PendingDeletionWorkplace[];
      session: Session;
    }
  | { kind: 'syncing_space'; name: string }
  | { kind: 'error'; session?: Session; message: string; retryTarget: RestoreRetryTarget | null };

function restoreErrorPhase(
  error: unknown,
  retryTarget: RestoreRetryTarget,
  fallback: string,
  session: Session | undefined = retryTarget.kind === 'load' ? undefined : retryTarget.session,
): SetupCloudRestorePhase {
  if (isSyncError(error, 'installation_revoked')) {
    return { kind: 'error', session, message: strings.installationRevokedError, retryTarget: null };
  }
  return {
    kind: 'error',
    session,
    message: error instanceof Error ? error.message : fallback,
    retryTarget,
  };
}

export function SetupCloudRestoreSection({
  candidateName,
  onCreateWorkplace,
  onBusyChange,
  disabled = false,
}: {
  candidateName?: string;
  readonly onCreateWorkplace?: () => void;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const recoveryCopy = recoverySetupCopy();
  const [phase, setPhase] = useState<SetupCloudRestorePhase>({ kind: 'checking_session' });
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const cancelLoad = useRef<(() => void) | null>(null);
  const busyCount = useRef(0);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
      cancelLoad.current?.();
    };
  }, []);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const beginBusy = useCallback(() => {
    busyCount.current++;
    if (busyCount.current === 1 && mounted.current) {
      setBusy(true);
    }
  }, []);

  const endBusy = useCallback(() => {
    busyCount.current = Math.max(0, busyCount.current - 1);
    if (busyCount.current === 0 && mounted.current) {
      setBusy(false);
    }
  }, []);

  const syncSpace = useCallback(
    async (space: ActiveCloudWorkplace, session: Session) => {
      beginBusy();
      onBusyChange?.(true);
      setPhase({ kind: 'syncing_space', name: space.name });
      try {
        const current = await cloudAuthService.getSession();
        if (!current || current.user.id !== session.user.id)
          throw new Error(recoverySetupCopy().accountChanged);
        await cloudAuthService.getProfileUser(current);
        if ((await cloudAuthService.getSession())?.user.id !== session.user.id)
          throw new Error(recoverySetupCopy().accountChanged);
        const wasDeviceRegistered = preferences.device.deviceRegistered;
        const metadataName = session.user.user_metadata?.display_name;
        const name =
          (typeof metadataName === 'string' ? metadataName.trim() : '') ||
          (candidateName ?? '').trim() ||
          (preferences.userName ?? '').trim() ||
          'User';
        const downloaded = await workplaceSnapshotSyncService.downloadCloudWorkplace(
          space.workplaceId,
          { activate: true, expectedAccountId: session.user.id },
        );
        if (!mounted.current) return;
        if ((await cloudAuthService.getSession())?.user.id !== session.user.id)
          throw new Error(recoverySetupCopy().accountChanged);
        if (!wasDeviceRegistered)
          finishDeviceSetup({ displayName: { value: name, source: 'user_entered' } });
        else if (preferences.userName !== name) preferences.setUserName(name);
        clearSetupDraft();
        workplaceService.publishActiveWorkplace(downloaded.workplaceId);
        if (wasDeviceRegistered) AppNavigation.toDashboard();
        else AppNavigation.finishSetupToDashboard();
      } catch (error) {
        if (mounted.current)
          setPhase(
            restoreErrorPhase(error, { kind: 'sync', space, session }, strings.cloudLoadFailed),
          );
      } finally {
        onBusyChange?.(false);
        endBusy();
      }
    },
    [beginBusy, candidateName, endBusy, onBusyChange],
  );
  const load = useCallback(
    async (knownSession?: Session) => {
      if (!mounted.current) return;
      cancelLoad.current?.();
      beginBusy();
      let session = knownSession;
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout>;
      const deadline = new Promise<void>((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(strings.setupCloudTimeout)),
          AppConfig.timing.setupCloudLoadTimeoutMs,
        );
        cancelLoad.current = () => {
          cancelled = true;
          resolve();
        };
      });
      const fetchSpaces = async () => {
        if (!session) {
          setPhase({ kind: 'checking_session' });
          session = (await cloudAuthService.getSession()) ?? undefined;
          if (cancelled) return;
          if (!session) {
            setPhase({ kind: 'signed_out' });
            return;
          }
        }
        setPhase({ kind: 'loading_spaces' });
        const enrollment = await cloudAuthService.resolveEnrollment();
        if (cancelled) return;
        if (
          enrollment.userId !== session.user.id ||
          (await cloudAuthService.getSession())?.user.id !== session.user.id
        )
          throw new Error(recoverySetupCopy().accountChanged);
        if (cancelled) return;
        const [local, cloud] = await Promise.all([
          listLocalWorkplacesWithSyncState(),
          cloudAuthService.listCloudWorkplaces(enrollment),
        ]);
        if (cancelled) return;
        if ((await cloudAuthService.getSession())?.user.id !== session.user.id)
          throw new Error(recoverySetupCopy().accountChanged);
        if (cancelled) return;
        const ids = new Set(local.map(item => item.cloudWorkplaceId).filter(Boolean));
        const active = cloud.workplaces.filter(
          (item): item is ActiveCloudWorkplace =>
            item.lifecycleStatus === 'active' && !ids.has(item.workplaceId),
        );
        const alreadyOnDeviceCount = cloud.workplaces.filter(
          item => item.lifecycleStatus === 'active' && ids.has(item.workplaceId),
        ).length;
        const pending = cloud.workplaces.filter(
          (item): item is PendingDeletionWorkplace => item.lifecycleStatus !== 'active',
        );
        if (active.length) setPhase({ kind: 'selecting_space', spaces: active, pending, session });
        else setPhase({ kind: 'no_spaces', pending, alreadyOnDeviceCount, session });
      };
      try {
        await Promise.race([fetchSpaces(), deadline]);
      } catch (error) {
        if (!cancelled)
          setPhase(restoreErrorPhase(error, { kind: 'load' }, strings.cloudLoadFailed, session));
      } finally {
        clearTimeout(timer!);
        if (!cancelled) cancelLoad.current = null;
        cancelled = true;
        endBusy();
      }
    },
    [beginBusy, endBusy],
  );
  useEffect(() => {
    void Promise.resolve().then(() => {
      if (mounted.current) void load();
    });
  }, [load]);
  const auth = useCloudAuthentication({
    allowSignUp: false,
    onResetSent: setResetNotice,
    onAuthenticated: async session => {
      if (mounted.current) await load(session);
    },
  });
  const restorePending = async (space: PendingDeletionWorkplace, session: Session) => {
    if (busyCount.current > 0 || disabled) return;
    beginBusy();
    onBusyChange?.(true);
    setPhase({ kind: 'loading_spaces' });
    try {
      const current = await cloudAuthService.getSession();
      if (!current || current.user.id !== session.user.id)
        throw new Error(recoverySetupCopy().accountChanged);
      await cloudAuthService.getProfileUser(current);
      if ((await cloudAuthService.getSession())?.user.id !== session.user.id)
        throw new Error(recoverySetupCopy().accountChanged);
      await workplaceCloudDeletionService.restoreCloudWorkplace(space.workplaceId, {
        expectedAccountId: session.user.id,
      });
      if (!mounted.current) return;
      if ((await cloudAuthService.getSession())?.user.id !== session.user.id)
        throw new Error(recoverySetupCopy().accountChanged);
      await load(session);
    } catch (error) {
      if (mounted.current)
        setPhase(
          restoreErrorPhase(error, { kind: 'restore_pending', space, session }, strings.error),
        );
    } finally {
      onBusyChange?.(false);
      endBusy();
    }
  };
  const retryPhase = (target: RestoreRetryTarget | null) => {
    if (!target || busyCount.current > 0 || disabled) return;
    if (target.kind === 'load') void load();
    else if (target.kind === 'sync') void syncSpace(target.space, target.session);
    else void restorePending(target.space, target.session);
  };
  const switchAccount = async (session: Session) => {
    if (busyCount.current > 0 || disabled) return;
    beginBusy();
    try {
      const local = await listLocalWorkplacesWithSyncState();
      if ((await cloudAuthService.getSession())?.user.id !== session.user.id) {
        await load();
        return;
      }
      if (local.some(item => item.cloudWorkplaceId || item.hasPendingPublish)) {
        AppNavigation.toCloudAccount({ signOutReview: '1' });
        return;
      }
      await cloudAuthService.signOutLocal();
      auth.setEmail('');
      auth.setPassword('');
      setPhase({ kind: 'signed_out' });
    } catch (error) {
      if (mounted.current)
        setPhase(restoreErrorPhase(error, { kind: 'load' }, strings.error, session));
    } finally {
      endBusy();
    }
  };
  const switchSession = 'session' in phase ? phase.session : undefined;
  const pending =
    phase.kind === 'no_spaces' || phase.kind === 'selecting_space' ? phase.pending : [];
  return (
    <Stack gap="md">
      {phase.kind === 'signed_out' && (
        <>
          <CloudAuthCard
            compact
            title={strings.setupCloudRestoreTitle}
            subtitle={strings.setupCloudRestoreSubtitle}
            allowSignUp={false}
            {...auth}
            profileName=""
            setProfileName={() => {}}
            profileError={null}
            isAuthSubmitting={busy || disabled || auth.isAuthSubmitting}
          />
          {resetNotice && <AppText variant="bodySmall">{resetNotice}</AppText>}
          {auth.authError && <ErrorStateView variant="inline" message={auth.authError} />}
        </>
      )}
      {phase.kind === 'checking_session' && (
        <LoadingView loading variant="inline" text={strings.setupCloudChecking} />
      )}
      {phase.kind === 'loading_spaces' && (
        <LoadingView loading variant="inline" text={strings.setupCloudLoading} />
      )}
      {phase.kind === 'syncing_space' && (
        <LoadingView loading variant="inline" text={strings.postSignInSyncingSpace(phase.name)} />
      )}
      {phase.kind === 'error' && phase.session && (
        <AppText>
          {recoveryCopy.signedInAs(phase.session.user.email ?? phase.session.user.id)}
        </AppText>
      )}
      {phase.kind === 'error' && (
        <ErrorStateView
          variant="inline"
          message={phase.message}
          onRetry={phase.retryTarget ? () => retryPhase(phase.retryTarget) : undefined}
        />
      )}
      {phase.kind === 'no_spaces' && (
        <AppText variant="body">
          {recoveryCopy.signedInAs(phase.session.user.email ?? phase.session.user.id)}
        </AppText>
      )}
      {phase.kind === 'no_spaces' && (
        <AppText variant="body" color="secondary">
          {phase.alreadyOnDeviceCount > 0
            ? strings.postSignInAllSpacesLocal
            : strings.postSignInNoSpacesTitle}
        </AppText>
      )}
      {phase.kind === 'no_spaces' && phase.alreadyOnDeviceCount === 0 && onCreateWorkplace && (
        <AppButton
          variant="primary"
          disabled={busy || disabled}
          onPress={onCreateWorkplace}
          testID="setup-cloud-create-workplace"
        >
          {strings.postSignInCreateFreshSpace}
        </AppButton>
      )}
      {phase.kind === 'selecting_space' && (
        <>
          <AppText variant="body">
            {recoveryCopy.signedInAs(phase.session.user.email ?? phase.session.user.id)}
          </AppText>
          <AppText variant="subheading">{strings.postSignInChooseSpaceTitle}</AppText>
          <AppText variant="body" color="secondary">
            {strings.postSignInChooseSpaceSubtitle}
          </AppText>
          <ListGroup variant="plain">
            {phase.spaces.map(space => (
              <ListRow
                key={space.workplaceId}
                title={space.name}
                subtitle={space.defaultCurrencyCode}
                disabled={busy || disabled}
                onPress={() => {
                  if (busyCount.current > 0 || disabled) return;
                  void syncSpace(space, phase.session);
                }}
                testID={`setup-cloud-space-${space.workplaceId}`}
              />
            ))}
          </ListGroup>
        </>
      )}
      {switchSession && (
        <AppButton
          variant="ghost"
          disabled={busy || disabled}
          onPress={() => void switchAccount(switchSession)}
          testID="setup-cloud-switch-account"
        >
          {recoveryCopy.switchAccount}
        </AppButton>
      )}
      {pending.length > 0 && (
        <AppText variant="overline" color="secondary">
          {strings.pendingDeletionsHeader}
        </AppText>
      )}
      {pending.map(space => (
        <Stack key={space.workplaceId} gap="xs">
          <AppText variant="body">{space.name}</AppText>
          <AppText variant="bodySmall" color="secondary">
            {space.canRestore
              ? recoveryCopy.restoreBy(new Date(space.deletionExpiresAt).toLocaleString())
              : recoveryCopy.deadlinePassed}
          </AppText>
          {space.canRestore && (
            <AppButton
              variant="secondary"
              disabled={busy || disabled}
              onPress={() => {
                if (phase.kind === 'no_spaces' || phase.kind === 'selecting_space')
                  void restorePending(space, phase.session);
              }}
              testID={`setup-cloud-restore-${space.workplaceId}`}
            >
              Restore
            </AppButton>
          )}
        </Stack>
      ))}
    </Stack>
  );
}
