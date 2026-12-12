import { storage } from '@/src/data/storage/storage';
import { generator } from '@/src/utils/idGenerator';
import { parseDeviceEnrollmentResponse, type DeviceEnrollment } from './contracts';

const INSTALLATION_KEY = 'cloud_sync.installation_key';
const ENROLLMENT_KEY = 'cloud_sync.device_enrollment';
const DISCLOSURE_ACCEPTED_KEY = 'cloud_sync_plaintext_disclosure_accepted';

export function getInstallationKey(): string {
  const existing = storage.getString(INSTALLATION_KEY);
  if (existing) return existing;
  const key = generator();
  storage.set(INSTALLATION_KEY, key);
  return key;
}
export function getCachedDeviceEnrollment(): DeviceEnrollment | null {
  const raw = storage.getString(ENROLLMENT_KEY);
  if (!raw) return null;
  try {
    return parseDeviceEnrollmentResponse(JSON.parse(raw));
  } catch {
    return null;
  }
}
export function cacheDeviceEnrollment(enrollment: DeviceEnrollment): void {
  storage.set(ENROLLMENT_KEY, JSON.stringify(enrollment));
}
export function clearDeviceEnrollment(): void {
  storage.remove(ENROLLMENT_KEY);
}
export function clearCloudSyncIdentity(): void {
  clearDeviceEnrollment();
  storage.remove(INSTALLATION_KEY);
}
export function hasAcceptedPlaintextUploadDisclosure(): boolean {
  return storage.getBoolean(DISCLOSURE_ACCEPTED_KEY) === true;
}
export function recordPlaintextUploadDisclosureAccepted(): void {
  storage.set(DISCLOSURE_ACCEPTED_KEY, true);
}
export function clearPlaintextUploadDisclosureAccepted(): void {
  storage.remove(DISCLOSURE_ACCEPTED_KEY);
}
