import type { CopyToneId } from '@/src/constants/copy/copyTone';

const classic = {
  account: 'Account',
  manageSpaces: 'Manage Spaces',
  spacesDescription: 'Manage Spaces on this device and in the cloud.',
  onDevice: 'On this device',
  inCloud: 'Available in the cloud',
  deleted: 'Recently deleted',
  open: 'Open',
  manage: 'Manage',
  review: 'Review',
  enable: 'Enable sync',
  nameLocal: 'Name on this device',
  nameShared: 'Name',
  saveDevice: 'Save on this device',
  saveAccount: 'Save to account and device',
  useDeviceForAccount: 'Use device name for account',
  devices: 'Devices',
  checkingDevices: 'Checking devices…',
  devicesUnavailable: 'Device count unavailable',
  signInForCloud: 'Sign in to see Spaces available in the cloud.',
  syncUnavailable: 'Sync status unavailable',
  retry: 'Retry',
};
const friendly: typeof classic = {
  ...classic,
  spacesDescription: 'See and manage your Spaces here and in the cloud.',
  signInForCloud: 'Sign in to see your Spaces in the cloud.',
  syncUnavailable: 'We couldn’t load sync status',
};
export const accountSpacesCopy = (tone: CopyToneId): typeof classic =>
  tone === 'classic' ? classic : friendly;
