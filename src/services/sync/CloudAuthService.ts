import { Platform } from 'react-native';
import type { SupabaseClient, AuthChangeEvent, Session } from '@supabase/supabase-js';
import { AppConfig } from '@/src/constants/app-config';
import type { WorkplaceId } from '@/src/types/ids';
import {
  cacheDeviceEnrollment,
  clearCloudSyncIdentity,
  clearDeviceEnrollment,
  getCachedDeviceEnrollment,
  getInstallationKey,
} from './deviceEnrollmentStore';
import { getSupabaseClient } from './supabaseClient';
import {
  isUnsupportedSyncContractErrorMessage,
  parseCloudIdentityResponse,
  parseDeletionErrorTimestamp,
  parseDeviceEnrollmentResponse,
  parseOwnedWorkplacesResponse,
  parseWorkplaceAccessAuthorizationResponse,
  SYNC_CLIENT_SCHEMA_VERSION,
  SYNC_CONTRACT_VERSION,
  SyncAccessDeniedError,
  SyncAuthRequiredError,
  SyncContractVersionUnsupportedError,
  SyncDeviceNotEnrolledError,
  SyncWorkplaceDeletionExpiredError,
  SyncWorkplaceDeletionPendingError,
  type DeviceEnrollment,
} from './contracts';

function throwSyncError(error: { message: string }): never {
  if (isUnsupportedSyncContractErrorMessage(error.message))
    throw new SyncContractVersionUnsupportedError(error.message);
  if (error.message.includes('WORKPLACE_DELETION_EXPIRED'))
    throw new SyncWorkplaceDeletionExpiredError(
      error.message,
      parseDeletionErrorTimestamp(error.message),
    );
  if (error.message.includes('WORKPLACE_DELETION_PENDING'))
    throw new SyncWorkplaceDeletionPendingError(
      error.message,
      parseDeletionErrorTimestamp(error.message),
    );
  if (error.message.includes('WORKPLACE_ACCESS_DENIED'))
    throw new SyncAccessDeniedError(error.message);
  if (error.message.includes('DEVICE_NOT_ENROLLED') || error.message.includes('DEVICE_REVOKED'))
    throw new SyncDeviceNotEnrolledError(error.message);
  if (error.message.includes('UNAUTHENTICATED')) throw new SyncAuthRequiredError(error.message);
  throw new Error(error.message);
}
export class CloudAuthService {
  constructor(private readonly providedClient?: SupabaseClient) {}
  private get client(): SupabaseClient {
    return this.providedClient ?? getSupabaseClient();
  }
  async signUpWithEmail(credentials: { email: string; password: string }) {
    clearDeviceEnrollment();
    const { data, error } = await this.client.auth.signUp(credentials);
    if (error) throwSyncError(error);
    return data;
  }
  async signInWithEmail(credentials: { email: string; password: string }) {
    clearDeviceEnrollment();
    const { data, error } = await this.client.auth.signInWithPassword(credentials);
    if (error) throwSyncError(error);
    return data;
  }
  async signOut(): Promise<void> {
    try {
      const { error } = await this.client.auth.signOut();
      if (error) throwSyncError(error);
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
    if (error) throwSyncError(error);
    return data.session;
  }
  onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) {
    return this.client.auth.onAuthStateChange(callback);
  }
  private async requireSession(): Promise<void> {
    if (!(await this.getSession()))
      throw new SyncAuthRequiredError('Sign in to access cloud workplaces');
  }
  async ensureUserIdentity() {
    await this.requireSession();
    const { data, error } = await this.client.rpc('resolve_current_user');
    if (error) throwSyncError(error);
    return parseCloudIdentityResponse(data);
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
      p_app_version: AppConfig.appVersion,
    });
    if (error) throwSyncError(error);
    const enrollment = parseDeviceEnrollmentResponse(data);
    if (enrollment.installationKey !== installationKey)
      throw new Error('Unexpected installation key');
    cacheDeviceEnrollment(enrollment);
    return enrollment;
  }
  async listOwnedCloudWorkplaces(providedEnrollment?: DeviceEnrollment) {
    await this.requireSession();
    const enrollment =
      providedEnrollment ?? getCachedDeviceEnrollment() ?? (await this.enrollCurrentDevice());
    const { data, error } = await this.client.rpc('list_owned_workplaces', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_origin_device_id: enrollment.deviceId,
      p_client_schema_version: SYNC_CLIENT_SCHEMA_VERSION,
      p_client_app_version: AppConfig.appVersion,
    });
    if (error) throwSyncError(error);
    return parseOwnedWorkplacesResponse(data);
  }
  async authorizeWorkplaceAccess(workplaceId: WorkplaceId, providedEnrollment?: DeviceEnrollment) {
    await this.requireSession();
    const enrollment =
      providedEnrollment ?? getCachedDeviceEnrollment() ?? (await this.enrollCurrentDevice());
    const { data, error } = await this.client.rpc('authorize_workplace_access', {
      p_contract_version: SYNC_CONTRACT_VERSION,
      p_workplace_id: workplaceId,
      p_origin_device_id: enrollment.deviceId,
    });
    if (error) throwSyncError(error);
    const authorization = parseWorkplaceAccessAuthorizationResponse(data);
    if (
      authorization.workplaceId !== workplaceId ||
      authorization.originDeviceId !== enrollment.deviceId
    ) {
      throw new SyncAccessDeniedError('Unexpected workplace access authorization');
    }
    return authorization;
  }
}
export const cloudAuthService = new CloudAuthService();
