import type { CopyToneId } from '@/src/constants/copy/copyTone';

const classic = {
  account: 'Account',
  manageSpaces: 'Manage workplaces',
  spacesDescription: 'Manage workplaces on this device and in the cloud.',
  onDevice: 'On this device',
  inCloud: 'Available in the cloud',
  deleted: 'Recently deleted',
  open: 'Open',
  manage: 'Manage',
  review: 'Review',
  enable: 'Enable sync',
  nameLocal: 'Name on this device',
  nameShared: 'Name',
  save: 'Save',
  saveDeviceOnly: 'Save on this device only',
  useDeviceForAccount: 'Use device name for account',
  devices: 'Registered devices',
  checkingDevices: 'Checking devices…',
  devicesUnavailable: 'Device count unavailable',
  signInForCloud: 'Sign in to see workplaces available in the cloud.',
  syncUnavailable: 'Sync status unavailable',
  retry: 'Retry',
};
const friendly: typeof classic = {
  ...classic,
  manageSpaces: 'Manage spaces',
  spacesDescription: 'See and manage your spaces here and in the cloud.',
  signInForCloud: 'Sign in to see your spaces in the cloud.',
  syncUnavailable: 'We couldn’t load sync status',
};
export const accountSpacesCopy = (tone: CopyToneId): typeof classic =>
  tone === 'classic' ? classic : friendly;
