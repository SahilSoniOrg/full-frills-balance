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
  note: 'Device registrations do not show recent activity. Removing a registration does not sign the device out or erase its data; it can register again while signed in.',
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
