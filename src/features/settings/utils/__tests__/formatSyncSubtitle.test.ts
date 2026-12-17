import {
  disambiguatedDeviceLabel,
  formatDeviceLastActive,
  formatDeviceRegistrationDate,
  formatSyncSubtitle,
} from '../formatSyncSubtitle';
import type { EnrolledDevice } from '@/src/services/sync/contracts';

const now = Date.UTC(2026, 11, 15, 12);
test.each([
  [0, 'just now'],
  [59_999, 'just now'],
  [60_000, '1m ago'],
  [3_599_999, '59m ago'],
  [3_600_000, '1h ago'],
  [86_399_999, '23h ago'],
  [86_400_000, 'yesterday'],
  [172_800_000, '2d ago'],
  [518_400_000, '6d ago'],
  [604_800_000, 'Dec 8'],
  [-60_000, 'just now'],
])('formats elapsed time %i', (elapsed, expected) => {
  expect(formatDeviceLastActive(now - elapsed, now)).toBe(expected);
});

test('preserves status and omits timestamps for local or never synced workplaces', () => {
  expect(formatSyncSubtitle('synced', now - 60_000, now)).toBe('Synced · Last synced 1m ago');
  expect(formatSyncSubtitle('local_only', now, now)).toBe('Local only');
  expect(formatSyncSubtitle('never_synced', now, now)).toBe('Not synced yet');
  expect(formatSyncSubtitle('synced', null, now)).toBe('Synced');
});

test('only adds an identifier when resolved device names match', () => {
  const a = { deviceName: 'Phone', deviceId: 'aaaa-1234' } as EnrolledDevice;
  const b = { deviceName: 'Phone', deviceId: 'bbbb-5678' } as EnrolledDevice;
  const c = { deviceName: 'Tablet', deviceId: 'cccc-9876' } as EnrolledDevice;
  expect(disambiguatedDeviceLabel(a, [a, b, c])).toBe('Phone #aaaa-1234');
  expect(disambiguatedDeviceLabel(c, [a, b, c])).toBe('Tablet');
});

test('duplicate names stay distinct even when identifiers share a suffix', () => {
  const a = { deviceName: 'Phone', deviceId: 'aaaa-1234' } as EnrolledDevice;
  const b = { deviceName: 'Phone', deviceId: 'bbbb-1234' } as EnrolledDevice;
  expect(disambiguatedDeviceLabel(a, [a, b])).not.toBe(disambiguatedDeviceLabel(b, [a, b]));
});

test('registration date includes the year using the device locale', () => {
  expect(formatDeviceRegistrationDate(now)).toBe(
    new Date(now).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
  );
});
