import * as Device from 'expo-device';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import {
  cacheDeviceEnrollment,
  clearCloudSyncIdentity,
  clearDeviceEnrollment,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from './deviceEnrollmentStore';
import {
  getOAuthSupabaseClient,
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
  type EnrolledDevice,
} from './contracts';

export type CloudOAuthProvider = 'google' | 'apple';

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
    clearDeviceEnrollment();
    const { email, password, displayName } = credentials;
    const { data, error } = await this.client.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName.trim() } },
    });
    if (error) throwSyncRpcError(error);
    return data;
  }
  async signInWithEmail(credentials: { email: string; password: string }) {
    clearDeviceEnrollment();
    const { data, error } = await this.client.auth.signInWithPassword(credentials);
    if (error) throwSyncRpcError(error);
    return data;
  }
  async signInWithOAuth(provider: CloudOAuthProvider): Promise<Session | null> {
    const isWeb = Platform.OS === 'web';
    const redirectTo = isWeb
      ? `${window.location.origin}${window.location.pathname}${window.location.search}`
      : 'fullfrillsbalance://cloud-account';
    const authClient = getOAuthSupabaseClient();
    clearDeviceEnrollment();
    setOAuthFlowPending(true);
    try {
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
      return await this.adoptOAuthSession(sessionData.session);
    } finally {
      setOAuthFlowPending(false);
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
    const { error } = await this.client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: Linking.createURL('/reset-password'),
    });
    if (error) throwSyncRpcError(error);
  }
  async signOutLocal(): Promise<void> {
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
      // Device sign-out must drop this install's cloud identity even when the
      // local Supabase session cannot be cleared (offline / storage errors).
      clearCloudSyncIdentity();
    }
  }
  async getSession(): Promise<Session | null> {
    const { data, error } = await this.client.auth.getSession();
    if (error) throwSyncRpcError(error);
    if (data.session) return data.session;
    if (!isOAuthFlowPending()) return null;
    const { data: oauthData, error: oauthError } = await getOAuthSupabaseClient().auth.getSession();
    if (oauthError) throwSyncRpcError(oauthError);
    if (!oauthData.session) return null;
    return this.adoptOAuthSession(oauthData.session);
  }
  subscribeToAuthStateChange(listener: (session: Session | null) => void): () => void {
    const { data } = this.client.auth.onAuthStateChange((_event, session) => listener(session));
    return () => data.subscription.unsubscribe();
  }
  private async requireSession(): Promise<void> {
    if (!(await this.getSession()))
      throw new SyncError('auth_required', 'Sign in to access cloud workplaces');
  }
  /** One session check, then the supplied enrollment, a cached enrollment, or a fresh RPC. */
  async resolveEnrollment(provided?: DeviceEnrollment): Promise<DeviceEnrollment> {
    if (provided) {
      await this.requireSession();
      return provided;
    }
    const cached = getCachedDeviceEnrollment();
    if (cached) {
      await this.requireSession();
      return cached;
    }
    return this.enrollCurrentDevice();
  }
  async enrollCurrentDevice() {
    await this.requireSession();
    const platform =
      Platform.OS === 'ios' || Platform.OS === 'android' || Platform.OS === 'web'
        ? Platform.OS
        : 'unknown';
    const installationKey = getInstallationKey();
    const deviceName = resolveCurrentDeviceName();
    const { data, error } = await this.client.rpc('enroll_device', {
      p_installation_key: installationKey,
      p_platform: platform,
      p_device_name: deviceName,
    });
    if (error) throwSyncRpcError(error);
    const enrollment = parseDeviceEnrollmentResponse(data);
    if (enrollment.installationKey !== installationKey)
      throw new Error('Unexpected installation key');
    cacheDeviceEnrollment(enrollment);
    return enrollment;
  }
  async listCloudWorkplaces(providedEnrollment?: DeviceEnrollment) {
    const enrollment = await this.resolveEnrollment(providedEnrollment);
    const { data, error } = await this.client.rpc('list_cloud_workplaces', {
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throwSyncRpcError(error);
    return parseCloudWorkplacesResponse(data);
  }
  async listEnrolledDevices(providedEnrollment?: DeviceEnrollment): Promise<EnrolledDevice[]> {
    const enrollment = await this.resolveEnrollment(providedEnrollment);
    const { data, error } = await this.client.rpc('list_enrolled_devices', {
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throwSyncRpcError(error);
    return parseEnrolledDevicesResponse(data).devices;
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
