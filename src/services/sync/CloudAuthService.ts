import { prepareReturningDevice } from './returningDeviceReview';
import { requestInstallationCheck } from './installationChecks';
import { webOAuthCallback, setWebOAuthFailure } from './webOAuthCallback';
import * as Device from 'expo-device';
import {
  beginAccountTransition,
  completeAccountTransition,
  currentAccountTransition,
  getAccountTransitionSnapshot,
  withAccountTransitionLock,
} from './accountTransitionLock';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';
import {
  cacheDeviceEnrollment,
  clearPlaintextUploadDisclosureAccepted,
  clearDeviceEnrollment,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from './deviceEnrollmentStore';
import {
  getOAuthSupabaseClient,
  getRecoverySupabaseClient,
  getSupabaseClient,
  isOAuthFlowPending,
  clearOAuthSessionLocally,
  saveProfileName,
  setOAuthFlowPending,
} from './supabaseClient';
import {
  parseDeviceEnrollmentResponse,
  parseEnrolledDevicesResponse,
  parseRevokeDeviceResponse,
  parseCloudWorkplacesResponse,
  SyncError,
  throwSyncRpcError,
  type DeviceEnrollment,
  type DeviceEnrollmentId,
} from './contracts';

export type CloudOAuthProvider = 'google' | 'apple';

function throwAuthError(error: { message: string; code?: string }): never {
  if (error.code) throw Object.assign(new Error(error.message), { code: error.code });
  throwSyncRpcError(error);
}

function resolveCurrentDeviceName(): string {
  const candidates = [Device.deviceName, Device.modelName];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim().slice(0, 120);
    }
  }
  if (Platform.OS === 'web') return 'Web browser';
  if (Platform.OS === 'ios') return 'iOS device';
  if (Platform.OS === 'android') return 'Android device';
  return 'Device';
}

export class CloudAuthService {
  constructor(private readonly providedClient?: SupabaseClient) {}
  private get client(): SupabaseClient {
    return this.providedClient ?? getSupabaseClient();
  }
  async signUpWithEmail(credentials: { email: string; password: string; displayName: string }) {
    return withAccountTransitionLock(async () => {
      const transition = beginAccountTransition();
      try {
        clearDeviceEnrollment();
        const { email, password, displayName } = credentials;
        const { data, error } = await this.client.auth.signUp({
          email,
          password,
          options: { data: { display_name: displayName.trim() } },
        });
        if (error) throwAuthError(error);
        return data;
      } finally {
        completeAccountTransition(transition);
      }
    });
  }
  async resendConfirmation(email: string): Promise<void> {
    const { error } = await this.client.auth.resend({ type: 'signup', email: email.trim() });
    if (error) throwAuthError(error);
  }
  async signInWithEmail(credentials: { email: string; password: string }) {
    return withAccountTransitionLock(async () => {
      const transition = beginAccountTransition();
      try {
        clearDeviceEnrollment();
        const { data, error } = await this.client.auth.signInWithPassword(credentials);
        if (error) throwAuthError(error);
        return data;
      } finally {
        completeAccountTransition(transition);
      }
    });
  }
  async signInWithOAuth(provider: CloudOAuthProvider): Promise<Session | null> {
    const oauthGeneration = beginAccountTransition();
    try {
      const isWeb = Platform.OS === 'web';
      const redirectTo = isWeb
        ? `${window.location.origin}${window.location.pathname}${window.location.search}`
        : 'fullfrillsbalance://cloud-account';
      const authClient = getOAuthSupabaseClient();
      clearDeviceEnrollment();
      setOAuthFlowPending(true);
      const { data, error } = await authClient.auth.signInWithOAuth({
        provider,
        options: { redirectTo, skipBrowserRedirect: !isWeb },
      });
      if (error) throwSyncRpcError(error);
      if (isWeb) return null;
      if (!data.url) throw new Error('Could not start sign-in. Try again.');

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type !== 'success') return null;
      const callback = new URL(result.url);
      const fragment = new URLSearchParams(callback.hash.slice(1));
      const callbackError =
        callback.searchParams.get('error_description') ?? fragment.get('error_description');
      if (callbackError) throw new Error(callbackError);
      const code = callback.searchParams.get('code');
      if (!code) throw new Error('Sign-in did not return a code. Try again.');
      const flowId = callback.searchParams.get('sb_flow_id');
      const { data: sessionData, error: exchangeError } =
        await authClient.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
      if (exchangeError) throwSyncRpcError(exchangeError);
      if (!sessionData.session) throw new Error('Sign-in did not return a session. Try again.');
      return await withAccountTransitionLock(() => {
        if (currentAccountTransition() !== oauthGeneration) {
          throw new Error('The cloud account changed. Try signing in again.');
        }
        return this.adoptOAuthSession(sessionData.session!);
      });
    } finally {
      try {
        setOAuthFlowPending(false);
      } finally {
        completeAccountTransition(oauthGeneration);
      }
    }
  }
  private async adoptOAuthSession(oauthSession: Session): Promise<Session> {
    const { data, error } = await this.client.auth.setSession({
      access_token: oauthSession.access_token,
      refresh_token: oauthSession.refresh_token,
    });
    if (error) throwSyncRpcError(error);
    if (!data.session) throw new Error('Sign-in did not return a session. Try again.');
    await clearOAuthSessionLocally().catch(() => {});
    setOAuthFlowPending(false);
    return data.session;
  }
  async getProfileUser(session: Session) {
    const { data, error } = await this.client.auth.getUser(session.access_token);
    if (error) throwSyncRpcError(error);
    if (data.user?.id !== session.user.id) throw new Error('Account changed. Try again.');
    return data.user;
  }
  async updateDisplayName(accountId: string, displayName: string): Promise<void> {
    const name = displayName.trim();
    if (!name) throw new Error('Display name is required');
    const session = await this.getSession();
    if (!session?.access_token || session.user.id !== accountId)
      throw new Error('Account changed. Try again.');
    await this.getProfileUser(session);
    if ((await this.getSession())?.user.id !== accountId)
      throw new Error('Account changed. Try again.');
    await saveProfileName(session.access_token, name);
    if ((await this.getSession())?.user.id !== accountId)
      throw new Error('Account changed. Try again.');
  }
  async requestPasswordReset(email: string): Promise<void> {
    const { error } = await getRecoverySupabaseClient().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: Linking.createURL('/reset-password'),
    });
    if (error) throwAuthError(error);
  }
  async signOutLocal(alreadyLocked = false): Promise<void> {
    if (!alreadyLocked) return withAccountTransitionLock(() => this.signOutLocal(true));
    const transition = beginAccountTransition();
    try {
      const { error } = await this.client.auth.signOut({ scope: 'local' });
      if (error) throwSyncRpcError(error);
    } finally {
      try {
        await getOAuthSupabaseClient().auth.signOut({ scope: 'local' });
      } catch {
        // The auxiliary OAuth client is best-effort; the active session below is authoritative.
      }
      setOAuthFlowPending(false);
      // Clear the account-scoped cache even if local sign-out fails.
      try {
        clearDeviceEnrollment();
      } finally {
        completeAccountTransition(transition);
      }
    }
  }
  private webExchange?: Promise<Session | null>;

  async getSession(adoptOAuth = true): Promise<Session | null> {
    const { data, error } = await this.client.auth.getSession();
    if (error) throwSyncRpcError(error);
    if (data.session || !adoptOAuth) return data.session;
    if (Platform.OS === 'web') {
      if (this.webExchange) return this.webExchange;
      const callback = webOAuthCallback(true);
      if (!callback) return null;
      const generation = currentAccountTransition();
      this.webExchange = this.finishWebOAuth(callback, generation)
        .catch(() => {
          if (currentAccountTransition() === generation) setWebOAuthFailure(true);
          return null;
        })
        .finally(() => {
          this.webExchange = undefined;
        });
      return this.webExchange;
    }
    if (!isOAuthFlowPending()) return null;
    const generation = currentAccountTransition();
    const { data: oauthData, error: oauthError } = await getOAuthSupabaseClient().auth.getSession();
    if (oauthError) throwSyncRpcError(oauthError);
    if (!oauthData.session) return null;
    return this.adoptPendingSession(oauthData.session, generation);
  }

  private async finishWebOAuth(
    callback: NonNullable<ReturnType<typeof webOAuthCallback>>,
    generation: number,
  ) {
    const { code, flowId, denied } = callback;
    if (denied || !code) throw new Error('OAuth callback failed');
    const { data, error } = await getOAuthSupabaseClient().auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined,
    );
    if (error || !data.session) throw new Error('OAuth exchange failed');
    return this.adoptPendingSession(data.session, generation);
  }

  private adoptPendingSession(session: Session, generation: number) {
    return withAccountTransitionLock(async () => {
      const { data: current, error } = await this.client.auth.getSession();
      if (error) throwSyncRpcError(error);
      if (current.session) return current.session;
      if (currentAccountTransition() !== generation) return null;
      if (Platform.OS !== 'web' && !isOAuthFlowPending()) return null;
      return this.adoptOAuthSession(session);
    });
  }
  subscribeToAuthStateChange(listener: (session: Session | null) => void): () => void {
    const { data } = this.client.auth.onAuthStateChange((event, session) => {
      // INITIAL_SESSION is subscription setup, and TOKEN_REFRESHED preserves identity.
      // Other events invalidate owner checks so mounted Spaces re-evaluate immediately.
      const affectsIdentity = event !== 'INITIAL_SESSION' && event !== 'TOKEN_REFRESHED';
      const transition = affectsIdentity ? beginAccountTransition() : null;
      try {
        listener(session);
      } finally {
        if (transition !== null) completeAccountTransition(transition);
      }
    });
    return () => data.subscription.unsubscribe();
  }
  private async requireSession(): Promise<Session> {
    const session = await this.getSession();
    if (!session) throw new SyncError('auth_required', 'Sign in to access cloud workplaces');
    return session;
  }
  async checkWorkplaceOwner(
    ownerId: string | null | undefined,
    enrollment?: DeviceEnrollment,
  ): Promise<'owner_unknown' | 'account_mismatch' | 'auth_required' | null> {
    if (!ownerId) return 'owner_unknown';
    const transition = getAccountTransitionSnapshot();
    if (transition.pending) return 'account_mismatch';
    const session = await this.getSession(false);
    if (!session) return 'auth_required';
    if (session.user.id !== ownerId || (enrollment && enrollment.userId !== ownerId))
      return 'account_mismatch';
    const { data, error } = await this.client.auth.getUser(session.access_token);
    if (error) throwSyncRpcError(error);
    const user = data.user;
    const latest = await this.getSession(false);
    const current = getAccountTransitionSnapshot();
    if (
      !user ||
      user.id !== ownerId ||
      latest?.user.id !== ownerId ||
      current.pending ||
      current.generation !== transition.generation
    )
      return 'account_mismatch';
    return null;
  }
  /** One session check, then the supplied enrollment, a cached enrollment, or a fresh RPC. */
  async resolveEnrollment(provided?: DeviceEnrollment): Promise<DeviceEnrollment> {
    const session = await this.requireSession();
    if (provided) {
      if (provided.userId !== session.user.id) throw new Error('Account changed. Try again.');
      return provided;
    }
    const cached = getCachedDeviceEnrollment();
    if (cached) {
      if (cached.userId === session.user.id && cached.installationKey === getInstallationKey())
        return cached;
      clearDeviceEnrollment();
    }
    return this.enrollForSession(session);
  }
  async enrollCurrentDevice() {
    return this.enrollForSession(await this.requireSession());
  }
  private readonly enrollments = new Map<string, Promise<DeviceEnrollment>>();

  private enrollForSession(session: Session) {
    const generation = currentAccountTransition();
    const installationKey = getInstallationKey();
    const key = JSON.stringify([
      session.user.id,
      session.access_token,
      installationKey,
      generation,
    ]);
    const existing = this.enrollments.get(key);
    if (existing) return existing;
    const pending = this.performEnrollment(session, installationKey, generation).finally(() => {
      this.enrollments.delete(key);
    });
    this.enrollments.set(key, pending);
    return pending;
  }

  private async performEnrollment(session: Session, installationKey: string, generation: number) {
    const isCurrent = () =>
      currentAccountTransition() === generation && getInstallationKey() === installationKey;
    const assertCurrent = async () => {
      const current = await this.getSession(false);
      if (
        !isCurrent() ||
        current?.user.id !== session.user.id ||
        current.access_token !== session.access_token
      )
        throw new Error('Account changed. Try again.');
    };
    const platform =
      Platform.OS === 'ios' || Platform.OS === 'android' || Platform.OS === 'web'
        ? Platform.OS
        : 'unknown';
    const deviceName = resolveCurrentDeviceName();
    const { data, error } = await this.client.rpc('enroll_device', {
      p_installation_key: installationKey,
      p_platform: platform,
      p_device_name: deviceName,
    });
    if (error) {
      if (error.message === 'INSTALLATION_REVOKED') requestInstallationCheck();
      throwSyncRpcError(error);
    }
    const enrollment = parseDeviceEnrollmentResponse(data);
    if (enrollment.installationKey !== installationKey)
      throw new Error('Unexpected installation key');
    if (enrollment.userId !== session.user.id) throw new Error('Account changed. Try again.');
    await assertCurrent();
    if (enrollment.reviewRequired) {
      await prepareReturningDevice(this.client, enrollment, isCurrent, assertCurrent);
      await assertCurrent();
      delete enrollment.reviewRequired;
    }
    if (!isCurrent()) throw new Error('Account changed. Try again.');
    cacheDeviceEnrollment(enrollment);
    return enrollment;
  }
  async listCloudWorkplaces(providedEnrollment?: DeviceEnrollment) {
    const enrollment = await this.resolveEnrollment(providedEnrollment);
    const { data, error } = await this.client.rpc('list_cloud_workplaces', {
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) {
      if (error.message.includes('DEVICE_NOT_ENROLLED')) {
        clearDeviceEnrollment();
        const fresh = await this.resolveEnrollment();
        const retry = await this.client.rpc('list_cloud_workplaces', {
          p_origin_device_id: fresh.deviceId,
        });
        if (retry.error) throwSyncRpcError(retry.error);
        return parseCloudWorkplacesResponse(retry.data);
      }
      throwSyncRpcError(error);
    }
    return parseCloudWorkplacesResponse(data);
  }
  /** Reconciles legacy ownerless links only when the active account's server list proves ownership. */
  async reconcileUnknownWorkplaceOwners(workplaceIds: readonly WorkplaceId[]): Promise<number> {
    if (workplaceIds.length === 0) return 0;
    return withAccountTransitionLock(async () => {
      const transition = getAccountTransitionSnapshot();
      if (transition.pending) throw new Error('Account is changing. Try again.');
      const session = await this.getSession(false);
      if (!session) throw new SyncError('auth_required', 'Sign in to access cloud workplaces');
      await this.getProfileUser(session);
      const enrollment = await this.resolveEnrollment();
      if (enrollment.userId !== session.user.id) throw new Error('Account changed. Try again.');
      const cloudWorkplaces = await this.listCloudWorkplaces(enrollment);
      const currentSession = await this.getSession(false);
      const latestTransition = getAccountTransitionSnapshot();
      if (
        currentSession?.user.id !== session.user.id ||
        latestTransition.pending ||
        latestTransition.generation !== transition.generation
      )
        throw new Error('Account changed. Try again.');

      const ownedCloudIds = new Set<string>(
        cloudWorkplaces.workplaces.map(workplace => workplace.workplaceId),
      );
      let reconciled = 0;
      for (const workplaceId of new Set(workplaceIds)) {
        const state = await workplaceSyncStateRepository.findState(workplaceId);
        const cloudWorkplaceId = state?.cloudWorkplaceId;
        if (!cloudWorkplaceId || state?.cloudAccountUserId || !ownedCloudIds.has(cloudWorkplaceId))
          continue;
        const assigned = await workplaceSyncStateRepository.assignVerifiedOwnerIfUnknown(
          workplaceId,
          cloudWorkplaceId,
          session.user.id,
          () => {
            const latest = getAccountTransitionSnapshot();
            return !latest.pending && latest.generation === transition.generation;
          },
        );
        if (assigned) {
          reconciled++;
          workplaceSyncStateRepository.notifyCloudLinked(workplaceId);
        }
      }
      return reconciled;
    });
  }
  async checkInstallation(): Promise<'signed_out' | 'unchanged' | 'resumed'> {
    const session = await this.getSession(false);
    if (!session) return 'unchanged';
    const key = getInstallationKey();
    const { data, error } = await this.client.rpc('installation_status', {
      p_user_id: session.user.id,
      p_installation_key: key,
    });
    if (error) throwSyncRpcError(error);
    if (data !== 'active' && data !== 'review' && data !== 'revoked')
      throw new Error('Invalid installation status');
    if (data === 'review') {
      if (
        (await this.getSession(false))?.access_token !== session.access_token ||
        key !== getInstallationKey()
      )
        return 'unchanged';
      await this.enrollForSession(session);
    }
    return withAccountTransitionLock(async () => {
      const current = await this.getSession(false);
      if (
        current?.user.id !== session.user.id ||
        current.access_token !== session.access_token ||
        getInstallationKey() !== key
      )
        return 'unchanged';
      if (data === 'revoked') {
        await this.signOutLocal(true);
        clearPlaintextUploadDisclosureAccepted();
        await workplaceSyncStateRepository.pauseRemovedInstallation(session.user.id);
        return 'signed_out';
      }
      return (await workplaceSyncStateRepository.resumeAllowedInstallation(session.user.id)) ||
        data === 'review'
        ? 'resumed'
        : 'unchanged';
    });
  }

  async allowDevice(targetDeviceId: DeviceEnrollmentId) {
    const enrollment = await this.resolveEnrollment();
    const { data, error } = await this.client.rpc('allow_device', {
      p_origin_device_id: enrollment.deviceId,
      p_target_device_id: targetDeviceId,
    });
    if (error) throwSyncRpcError(error);
    if (data !== targetDeviceId) throw new Error('Unexpected device');
  }

  async listDeviceRegistrations(
    providedEnrollment?: DeviceEnrollment,
  ): Promise<ReturnType<typeof parseEnrolledDevicesResponse>> {
    const enrollment = await this.resolveEnrollment(providedEnrollment);
    const { data, error } = await this.client.rpc('list_device_registrations', {
      p_origin_device_id: enrollment.deviceId,
    });
    // The owner may have already allowed this installation while it was offline.
    // Its old registration ID is gone even though it can now enroll again.
    if (!providedEnrollment && error?.message === 'DEVICE_NOT_ENROLLED') {
      const fresh = await this.enrollCurrentDevice();
      return this.listDeviceRegistrations(fresh);
    }
    if (error) throwSyncRpcError(error);
    return parseEnrolledDevicesResponse(data);
  }
  async revokeDevice(
    targetDeviceId: DeviceEnrollmentId,
    providedEnrollment?: DeviceEnrollment,
  ): Promise<DeviceEnrollmentId> {
    const enrollment = await this.resolveEnrollment(providedEnrollment);
    const { data, error } = await this.client.rpc('revoke_device', {
      p_origin_device_id: enrollment.deviceId,
      p_target_device_id: targetDeviceId,
    });
    if (error) throwSyncRpcError(error);
    return parseRevokeDeviceResponse(data).revokedDeviceId;
  }
}
export const cloudAuthService = new CloudAuthService();
