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
import { clearSetupDraft } from './SetupDraftStore';
import { finishDeviceSetup } from './setupFinishers';

type RestoreRetryTarget =
  | { kind: 'load' }
  | { kind: 'sync'; space: ActiveCloudWorkplace; session: Session }
  | { kind: 'restore_pending'; space: PendingDeletionWorkplace };

type SetupCloudRestorePhase =
  | { kind: 'signed_out' }
  | { kind: 'loading_spaces' }
  | { kind: 'no_spaces'; pending: PendingDeletionWorkplace[]; alreadyOnDeviceCount: number }
  | { kind: 'selecting_space'; spaces: ActiveCloudWorkplace[]; pending: PendingDeletionWorkplace[] }
  | { kind: 'syncing_space'; name: string }
  | { kind: 'error'; message: string; retryTarget: RestoreRetryTarget };

export function SetupCloudRestoreSection({
  onStartFreshSpace,
  candidateName,
  onBusyChange,
}: {
  onStartFreshSpace: () => void;
  candidateName?: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [phase, setPhase] = useState<SetupCloudRestorePhase>({ kind: 'loading_spaces' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmationPending, setConfirmationPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const busyCount = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      onBusyChange?.(false);
    };
  }, [onBusyChange]);

  const beginBusy = useCallback(() => {
    busyCount.current++;
    if (busyCount.current === 1 && mounted.current) {
      setBusy(true);
      onBusyChange?.(true);
    }
  }, [onBusyChange]);

  const endBusy = useCallback(() => {
    busyCount.current = Math.max(0, busyCount.current - 1);
    if (busyCount.current === 0 && mounted.current) {
      setBusy(false);
      onBusyChange?.(false);
    }
  }, [onBusyChange]);

  const syncSpace = useCallback(
    async (space: ActiveCloudWorkplace, session: Session) => {
      beginBusy();
      setPhase({ kind: 'syncing_space', name: space.name });
      try {
        const wasDeviceRegistered = preferences.device.deviceRegistered;
        const metadataName = session.user.user_metadata?.display_name;
        const name =
          (typeof metadataName === 'string' ? metadataName.trim() : '') ||
          (candidateName ?? '').trim() ||
          (preferences.userName ?? '').trim() ||
          'User';
        const downloaded = await workplaceSnapshotSyncService.downloadCloudWorkplace(
          space.workplaceId,
          { activate: true },
        );
        if (!mounted.current) return;
        if (!wasDeviceRegistered)
          finishDeviceSetup({ displayName: { value: name, source: 'user_entered' } });
        else if (preferences.userName !== name) preferences.setUserName(name);
        clearSetupDraft();
        workplaceService.publishActiveWorkplace(downloaded.workplaceId);
        if (wasDeviceRegistered) AppNavigation.toDashboard();
        else AppNavigation.finishSetupToDashboard();
      } catch (error) {
        if (mounted.current)
          setPhase({
            kind: 'error',
            message: error instanceof Error ? error.message : strings.cloudLoadFailed,
            retryTarget: { kind: 'sync', space, session },
          });
      } finally {
        endBusy();
      }
    },
    [beginBusy, candidateName, endBusy],
  );
  const fetchSpaces = useCallback(
    async (knownSession?: Session) => {
      const request = ++generation.current;
      try {
        const session = knownSession ?? (await cloudAuthService.getSession());
        if (!mounted.current || generation.current !== request) return;
        if (!session) {
          setPhase({ kind: 'signed_out' });
          return;
        }
        const [local, cloud] = await Promise.all([
          listLocalWorkplacesWithSyncState(),
          cloudAuthService.listCloudWorkplaces(),
        ]);
        if (!mounted.current || generation.current !== request) return;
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
        if (!preferences.device.deviceRegistered && !local.length && active.length === 1) {
          void syncSpace(active[0], session);
          return;
        }
        if (active.length) setPhase({ kind: 'selecting_space', spaces: active, pending });
        else setPhase({ kind: 'no_spaces', pending, alreadyOnDeviceCount });
      } catch (error) {
        if (mounted.current && generation.current === request)
          setPhase({
            kind: 'error',
            message: error instanceof Error ? error.message : strings.cloudLoadFailed,
            retryTarget: { kind: 'load' },
          });
      }
    },
    [syncSpace],
  );
  const load = useCallback(
    async (knownSession?: Session) => {
      beginBusy();
      if (mounted.current) setPhase({ kind: 'loading_spaces' });
      try {
        await fetchSpaces(knownSession);
      } finally {
        endBusy();
      }
    },
    [beginBusy, endBusy, fetchSpaces],
  );
  useEffect(() => {
    void Promise.resolve().then(() => {
      if (mounted.current) void load();
    });
  }, [load]);
  const submitAuth = async () => {
    if (busyCount.current > 0) return;
    beginBusy();
    setAuthError(null);
    try {
      const result = await cloudAuthService.signInWithEmail({ email: email.trim(), password });
      if (!mounted.current) return;
      if (result.session) await load(result.session);
      else setConfirmationPending(true);
    } catch (error) {
      if (mounted.current) setAuthError(error instanceof Error ? error.message : strings.error);
    } finally {
      endBusy();
    }
  };
  const submitOAuth = async (provider: 'apple' | 'google') => {
    if (busyCount.current > 0) return;
    beginBusy();
    setAuthError(null);
    try {
      const session = await cloudAuthService.signInWithOAuth(provider);
      if (!mounted.current) return;
      if (session) await load(session);
    } catch (error) {
      if (mounted.current) setAuthError(error instanceof Error ? error.message : strings.error);
    } finally {
      endBusy();
    }
  };
  const restorePending = async (space: PendingDeletionWorkplace) => {
    if (busyCount.current > 0) return;
    beginBusy();
    setPhase({ kind: 'loading_spaces' });
    try {
      await workplaceCloudDeletionService.restoreCloudWorkplace(space.workplaceId);
      if (!mounted.current) return;
      await load();
    } catch (error) {
      if (mounted.current)
        setPhase({
          kind: 'error',
          message: error instanceof Error ? error.message : strings.error,
          retryTarget: { kind: 'restore_pending', space },
        });
    } finally {
      endBusy();
    }
  };
  const retryPhase = (target: RestoreRetryTarget) => {
    if (target.kind === 'load') void load();
    else if (target.kind === 'sync') void syncSpace(target.space, target.session);
    else void restorePending(target.space);
  };
  const pending =
    phase.kind === 'no_spaces' || phase.kind === 'selecting_space' ? phase.pending : [];
  return (
    <Stack gap="md">
      <AppText variant="subheading" accessibilityRole="header">
        {strings.workplaces}
      </AppText>
      {phase.kind === 'signed_out' && (
        <>
          <CloudAuthCard
            compact
            allowSignUp={false}
            showSignUpName={false}
            authMode="signIn"
            setAuthMode={() => {}}
            email={email}
            setEmail={setEmail}
            password={password}
            setPassword={setPassword}
            showPassword={showPassword}
            toggleShowPassword={() => setShowPassword(value => !value)}
            emailError={null}
            passwordError={null}
            profileName=""
            setProfileName={() => {}}
            profileError={null}
            confirmationPending={confirmationPending}
            isAuthSubmitting={busy}
            isResettingPassword={busy}
            submitAuth={submitAuth}
            submitOAuth={submitOAuth}
            requestPasswordReset={async () => {
              try {
                await cloudAuthService.requestPasswordReset(email.trim());
                setAuthError(strings.forgotPasswordSent(email.trim()));
              } catch (error) {
                setAuthError(error instanceof Error ? error.message : strings.error);
              }
            }}
          />
          {authError && <ErrorStateView variant="inline" message={authError} />}
        </>
      )}
      {phase.kind === 'loading_spaces' && <LoadingView loading variant="inline" />}
      {phase.kind === 'syncing_space' && (
        <LoadingView loading variant="inline" text={strings.postSignInSyncingSpace(phase.name)} />
      )}
      {phase.kind === 'error' && (
        <ErrorStateView
          variant="inline"
          message={phase.message}
          onRetry={() => retryPhase(phase.retryTarget)}
        />
      )}
      {phase.kind === 'no_spaces' && (
        <AppText variant="body" color="secondary">
          {phase.alreadyOnDeviceCount > 0
            ? strings.postSignInAllSpacesLocal
            : strings.postSignInNoSpacesTitle}
        </AppText>
      )}
      {phase.kind === 'selecting_space' && (
        <>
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
                disabled={busy}
                onPress={() => {
                  if (busyCount.current > 0) return;
                  beginBusy();
                  setPhase({ kind: 'loading_spaces' });
                  void cloudAuthService
                    .getSession()
                    .then(async session => {
                      if (!mounted.current) return;
                      if (session) await syncSpace(space, session);
                      else await load();
                    })
                    .catch(error => {
                      if (mounted.current)
                        setPhase({
                          kind: 'error',
                          message: error instanceof Error ? error.message : strings.error,
                          retryTarget: { kind: 'load' },
                        });
                    })
                    .finally(endBusy);
                }}
                testID={`setup-cloud-space-${space.workplaceId}`}
              />
            ))}
          </ListGroup>
        </>
      )}
      {pending.length > 0 && (
        <AppText variant="overline" color="secondary">
          {strings.pendingDeletionsHeader}
        </AppText>
      )}
      {pending.map(space => (
        <Stack key={space.workplaceId} gap="xs">
          <AppText variant="body">{space.name}</AppText>
          {space.canRestore && (
            <AppButton
              variant="secondary"
              disabled={busy}
              onPress={() => void restorePending(space)}
              testID={`setup-cloud-restore-${space.workplaceId}`}
            >
              Restore
            </AppButton>
          )}
        </Stack>
      ))}
      {phase.kind === 'no_spaces' && phase.alreadyOnDeviceCount === 0 && (
        <AppButton variant="secondary" onPress={onStartFreshSpace} testID="setup-cloud-fresh-space">
          {strings.postSignInCreateFreshSpace}
        </AppButton>
      )}
    </Stack>
  );
}
