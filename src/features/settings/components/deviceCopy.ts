import type { CopyToneId } from '@/src/constants/copy/copyTone';

const classic = {
  thisDevice: 'This Device',
  localName: 'This device',
  localPreferences: 'Preferences here apply only to this installation.',
  otherDevices: 'Other Devices',
  loading: 'Loading devices…',
  signedOut: 'Sign in to see registered devices.',
  unavailable: 'Cloud devices are unavailable in this build.',
  error: 'Could not load devices.',
  retry: 'Retry',
  empty: 'No other registered devices.',
  registered: (date: string) => `Registration updated ${date}`,
  note: 'Device registrations do not show recent activity. Removing a device stops cloud sync. Downloaded data stays accessible on that device.',
  removedDevices: 'Removed devices',
  removed: (date: string) => `Removed ${date}`,
  allow: 'Allow again',
  allowTitle: 'Allow this device again?',
  allowMessage: (name: string) =>
    `“${name}” can reconnect. Cloud versions stay in place. Review pending changes on that device before syncing them.`,
  allowed: 'Device allowed to reconnect.',
  failed: 'Could not update this device. Check the list and try again.',
};
const friendly: typeof classic = {
  ...classic,
  signedOut: 'Sign in to see your registered devices.',
  error: 'We couldn’t load your devices.',
  empty: 'No other devices are registered.',
};
export function deviceCopy(tone: CopyToneId): typeof classic {
  return tone === 'classic' ? classic : friendly;
}
