import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { syncHealthLabel, type WorkplaceSyncHealth } from '@/src/hooks/useSyncStatus';
import type { EnrolledDevice } from '@/src/services/sync/contracts';

export function formatDevicePlatform(platform: string): string {
  switch (platform.toLowerCase()) {
    case 'ios':
      return 'iOS';
    case 'android':
      return 'Android';
    case 'web':
      return 'Web';
    default:
      return platform;
  }
}

export function formatDeviceLastActive(updatedAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(updatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDeviceRegistrationDate(updatedAt: number): string {
  if (!Number.isFinite(updatedAt) || Number.isNaN(new Date(updatedAt).getTime())) return '—';
  return new Date(updatedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function disambiguatedDeviceLabel(
  device: EnrolledDevice,
  allDevices: EnrolledDevice[],
): string {
  const name = device.deviceName || CLOUD_ACCOUNT_STRINGS.unknownDeviceName;
  const duplicates = allDevices.filter(
    item => (item.deviceName || CLOUD_ACCOUNT_STRINGS.unknownDeviceName) === name,
  );
  if (duplicates.length < 2) return name;
  return `${name} #${device.deviceId}`;
}

export function formatSyncSubtitle(
  health: WorkplaceSyncHealth | undefined,
  lastSyncedAt: number | null,
  now = Date.now(),
): string {
  const status = health ? syncHealthLabel(health) : CLOUD_ACCOUNT_STRINGS.syncStatusUnavailable;
  if (lastSyncedAt === null || health === 'local_only' || health === 'never_synced') return status;
  return [
    status,
    CLOUD_ACCOUNT_STRINGS.lastSyncedLabel(formatDeviceLastActive(lastSyncedAt, now)),
  ].join(' · ');
}
