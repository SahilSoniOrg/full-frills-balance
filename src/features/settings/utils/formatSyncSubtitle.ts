import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { EnrolledDevice } from '@/src/services/sync/contracts';
export { formatSyncSubtitle, formatDeviceLastActive } from '@/src/utils/formatSyncSubtitle';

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

export function formatDeviceRegistrationDate(updatedAt: number): string {
  if (!Number.isFinite(updatedAt) || Number.isNaN(new Date(updatedAt).getTime())) return '—';
  return new Date(updatedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function disambiguatedDeviceLabel(
  device: Pick<EnrolledDevice, 'deviceId' | 'deviceName'>,
  allDevices: Pick<EnrolledDevice, 'deviceId' | 'deviceName'>[],
): string {
  const name = device.deviceName || CLOUD_ACCOUNT_STRINGS.unknownDeviceName;
  const duplicates = allDevices.filter(
    item => (item.deviceName || CLOUD_ACCOUNT_STRINGS.unknownDeviceName) === name,
  );
  if (duplicates.length < 2) return name;
  return `${name} #${device.deviceId}`;
}
