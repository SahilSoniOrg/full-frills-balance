import { Platform } from 'react-native';
import type { SupabaseClient, AuthChangeEvent, Session } from '@supabase/supabase-js';
import {
  cacheDeviceEnrollment,
  clearCloudSyncIdentity,
  clearDeviceEnrollment,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from './deviceEnrollmentStore';
import { getSupabaseClient } from './supabaseClient';
import {
  parseDeviceEnrollmentResponse,
  parseOwnedWorkplacesResponse,
  SyncAuthRequiredError,
  throwSyncRpcError,
  type DeviceEnrollment,
} from './contracts';

export class CloudAuthService {
  constructor(private readonly providedClient?: SupabaseClient) {}
  private get client(): SupabaseClient {
    return this.providedClient ?? getSupabaseClient();
  }
  async signUpWithEmail(credentials: { email: string; password: string }) {
    clearDeviceEnrollment();
    const { data, error } = await this.client.auth.signUp(credentials);
    if (error) throwSyncRpcError(error);
    return data;
  }
  async signInWithEmail(credentials: { email: string; password: string }) {
    clearDeviceEnrollment();
    const { data, error } = await this.client.auth.signInWithPassword(credentials);
    if (error) throwSyncRpcError(error);
    return data;
  }
  async signOut(): Promise<void> {
    try {
      const { error } = await this.client.auth.signOut();
      if (error) throwSyncRpcError(error);
    } finally {
      clearDeviceEnrollment();
    }
  }
  async signOutLocal(): Promise<void> {
    try {
      await this.client.auth.signOut({ scope: 'local' });
    } catch {
      // Best-effort local session cleanup; Factory Reset also clears storage.
    } finally {
      clearCloudSyncIdentity();
    }
  }
  async getSession(): Promise<Session | null> {
    const { data, error } = await this.client.auth.getSession();
    if (error) throwSyncRpcError(error);
    return data.session;
  }
  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) {
    return this.client.auth.onAuthStateChange(callback);
  }
  private async requireSession(): Promise<void> {
    if (!(await this.getSession()))
      throw new SyncAuthRequiredError('Sign in to access cloud workplaces');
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
    const { data, error } = await this.client.rpc('enroll_device', {
      p_installation_key: installationKey,
      p_platform: platform,
    });
    if (error) throwSyncRpcError(error);
    const enrollment = parseDeviceEnrollmentResponse(data);
    if (enrollment.installationKey !== installationKey)
      throw new Error('Unexpected installation key');
    cacheDeviceEnrollment(enrollment);
    return enrollment;
  }
  async listOwnedCloudWorkplaces(providedEnrollment?: DeviceEnrollment) {
    const enrollment = await this.resolveEnrollment(
      providedEnrollment ?? getCachedDeviceEnrollment() ?? undefined,
    );
    const { data, error } = await this.client.rpc('list_owned_workplaces', {
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throwSyncRpcError(error);
    return parseOwnedWorkplacesResponse(data);
  }
}
export const cloudAuthService = new CloudAuthService();
