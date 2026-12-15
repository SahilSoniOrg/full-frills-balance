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
  | { kind: 'no_spaces'; pending: PendingDeletionWorkplace[] }
  | { kind: 'selecting_space'; spaces: ActiveCloudWorkplace[]; pending: PendingDeletionWorkplace[] }
  | { kind: 'syncing_space'; name: string }
  | { kind: 'error'; message: string; retryTarget: RestoreRetryTarget };

export function SetupCloudRestoreSection({ onStartFreshSpace }: { onStartFreshSpace: () => void }) {
  const [phase, setPhase] = useState<SetupCloudRestorePhase>({ kind: 'loading_spaces' });
  const [authMode, setAuthMode] = useState<'signIn' | 'signUp'>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [confirmationPending, setConfirmationPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const generation = useRef(0);
  const syncSpace = useCallback(async (space: ActiveCloudWorkplace, session: Session) => {
    setPhase({ kind: 'syncing_space', name: space.name });
    try {
      const wasDeviceRegistered = preferences.device.deviceRegistered;
      const metadataName = session.user.user_metadata?.display_name;
      const name =
        (typeof metadataName === 'string' ? metadataName.trim() : '') ||
        (preferences.userName ?? '').trim() ||
        'User';
      const downloaded = await workplaceSnapshotSyncService.downloadCloudWorkplace(
        space.workplaceId,
        { activate: true },
      );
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
    }
  }, []);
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
        const pending = cloud.workplaces.filter(
          (item): item is PendingDeletionWorkplace => item.lifecycleStatus !== 'active',
        );
        if (!local.length && active.length === 1) {
          void syncSpace(active[0], session);
          return;
        }
        if (active.length) setPhase({ kind: 'selecting_space', spaces: active, pending });
        else setPhase({ kind: 'no_spaces', pending });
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
      setPhase({ kind: 'loading_spaces' });
      await fetchSpaces(knownSession);
    },
    [fetchSpaces],
  );
  useEffect(() => {
    mounted.current = true;
    const generationRef = generation;
    void Promise.resolve().then(() => {
      if (mounted.current) void fetchSpaces();
    });
    return () => {
      mounted.current = false;
      generationRef.current++;
    };
  }, [fetchSpaces]);
  const submitAuth = async () => {
    if (busy) return;
    setBusy(true);
    setAuthError(null);
    try {
      const result =
        authMode === 'signIn'
          ? await cloudAuthService.signInWithEmail({ email: email.trim(), password })
          : await cloudAuthService.signUpWithEmail({
              email: email.trim(),
              password,
              displayName: (preferences.userName ?? '').trim() || 'User',
            });
      if (result.session) await load(result.session);
      else setConfirmationPending(true);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : strings.error);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const submitOAuth = async (provider: 'apple' | 'google') => {
    if (busy) return;
    setBusy(true);
    setAuthError(null);
    try {
      const session = await cloudAuthService.signInWithOAuth(provider);
      if (session) await load(session);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : strings.error);
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const restorePending = async (space: PendingDeletionWorkplace) => {
    setPhase({ kind: 'loading_spaces' });
    try {
      await workplaceCloudDeletionService.restoreCloudWorkplace(space.workplaceId);
      await load();
    } catch (error) {
      if (mounted.current)
        setPhase({
          kind: 'error',
          message: error instanceof Error ? error.message : strings.error,
          retryTarget: { kind: 'restore_pending', space },
        });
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
            showSignUpName={false}
            authMode={authMode}
            setAuthMode={setAuthMode}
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
          {strings.postSignInNoSpacesTitle}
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
                onPress={() => {
                  void cloudAuthService
                    .getSession()
                    .then(session => {
                      if (session) void syncSpace(space, session);
                      else void load();
                    })
                    .catch(error =>
                      setPhase({
                        kind: 'error',
                        message: error instanceof Error ? error.message : strings.error,
                        retryTarget: { kind: 'load' },
                      }),
                    );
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
              onPress={() => void restorePending(space)}
              testID={`setup-cloud-restore-${space.workplaceId}`}
            >
              Restore
            </AppButton>
          )}
        </Stack>
      ))}
      {phase.kind === 'no_spaces' && (
        <AppButton variant="secondary" onPress={onStartFreshSpace} testID="setup-cloud-fresh-space">
          {strings.postSignInCreateFreshSpace}
        </AppButton>
      )}
    </Stack>
  );
}
