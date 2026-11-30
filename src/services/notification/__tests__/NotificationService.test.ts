import ExpoNotificationTheme from '@/modules/expo-notification-theme';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import {
  NotificationService,
  SMS_REVIEW_CHANNEL,
  SMS_REVIEW_NOTIFICATION_TYPE,
} from '../NotificationService';

jest.mock('@/modules/expo-notification-theme', () => ({
  __esModule: true,
  default: {
    setAccentColor: jest.fn(),
  },
}));

jest.mock('expo-notifications', () => ({
  AndroidImportance: { NONE: 2, DEFAULT: 5 },
  SchedulableTriggerInputTypes: { CALENDAR: 'calendar', DAILY: 'daily', WEEKLY: 'weekly' },
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  cancelScheduledNotificationAsync: jest.fn(),
  dismissNotificationAsync: jest.fn(),
  getPresentedNotificationsAsync: jest.fn().mockResolvedValue([]),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  getNotificationChannelAsync: jest.fn().mockResolvedValue({ importance: 5 }),
  setNotificationHandler: jest.fn(),
}));
const permissions = jest.mocked(Notifications.getPermissionsAsync);
const schedule = jest.mocked(Notifications.scheduleNotificationAsync);
const intent = {
  type: SMS_REVIEW_NOTIFICATION_TYPE,
  inboxRecordId: 'local-inbox-id',
  workplaceId: 'local-workplace-id',
} as const;
const permission = (status: 'granted' | 'denied') =>
  ({
    status,
    granted: status === 'granted',
    canAskAgain: true,
    expires: 'never',
  }) as Notifications.NotificationPermissionsStatus;

const mockAndroidChannel = (
  overrides: Partial<Notifications.NotificationChannel> = {},
): Notifications.NotificationChannel => ({
  id: SMS_REVIEW_CHANNEL,
  name: 'SMS',
  importance: 5,
  bypassDnd: false,
  description: null,
  lightColor: '',
  lockscreenVisibility: 2,
  showBadge: false,
  sound: null,
  vibrationPattern: null,
  enableLights: false,
  enableVibrate: false,
  audioAttributes: {
    usage: 5,
    contentType: 4,
    flags: { enforceAudibility: false, requestHardwareAudioVideoSynchronization: false },
  },
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  permissions.mockResolvedValue(permission('granted'));
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockResolvedValue([]);
  jest.mocked(Notifications.getNotificationChannelAsync).mockResolvedValue(mockAndroidChannel());
});

it('keeps a newer reminder when an older permission check completes late', async () => {
  let resolve!: (value: Notifications.NotificationPermissionsStatus) => void;
  let requested!: () => void;
  const started = new Promise<void>(done => {
    requested = done;
  });
  permissions.mockImplementationOnce(() => {
    requested();
    return new Promise(done => {
      resolve = done;
    });
  });
  const service = new NotificationService();
  const older = service.scheduleReminder('daily', 8, 15);
  await started;
  const newer = service.scheduleReminder('weekly', 19, 45, 5);
  resolve(permission('granted'));
  await Promise.all([older, newer]);
  expect(schedule).toHaveBeenCalledTimes(1);
  expect(schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      trigger: expect.objectContaining({ hour: 19, minute: 45, weekday: 5 }),
    }),
  );
});

it('uses a stable local identity and puts the Android channel in the trigger', async () => {
  const os = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  try {
    await new NotificationService().deliverSmsReview(
      'sms-review:local-inbox-id',
      'A transaction needs review.',
      intent,
    );
    expect(schedule).toHaveBeenCalledWith({
      identifier: 'sms-review:local-inbox-id',
      content: {
        title: 'Transaction to review',
        body: 'A transaction needs review.',
        data: intent,
        color: '#16734C',
      },
      trigger: { channelId: SMS_REVIEW_CHANNEL },
    });
    const data = schedule.mock.calls[0][0].content?.data;
    expect(data).not.toHaveProperty('sender');
    expect(data).not.toHaveProperty('rawBody');
    expect(data).not.toHaveProperty('amount');
  } finally {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }
});

it('keeps delivery pending when permission or the SMS channel is blocked', async () => {
  permissions.mockResolvedValue(permission('denied'));
  expect(await new NotificationService().deliverSmsReview('sms-review:one', 'Review', intent)).toBe(
    false,
  );
  expect(schedule).not.toHaveBeenCalled();
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

it('uses the formatted title for a detailed transaction preview', async () => {
  await new NotificationService().deliverSmsReview(
    'sms-review:one',
    'Cafe Noon · HDFC Bank\nTap to review and log.',
    { ...intent, hasDetails: true },
    '₹200 spent',
  );
  expect(schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      content: expect.objectContaining({ title: '₹200 spent' }),
    }),
  );
});

it.each([
  [true, false, true],
  [false, false, false],
  [true, true, false],
] as const)(
  'exposes the Android transaction tone only for detailed, ungrouped previews (%s, %s)',
  async (hasDetails, grouped, includesTone) => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      await new NotificationService().deliverSmsReview(
        'sms-review:one',
        'Review transaction',
        { ...intent, hasDetails, grouped },
        'Review',
        'expense',
      );
      const data = schedule.mock.calls[0][0].content?.data;
      if (includesTone) {
        expect(data).toHaveProperty('notificationTone', 'expense');
      } else {
        expect(data).not.toHaveProperty('notificationTone');
      }
      expect(data).not.toHaveProperty('amount');
      expect(data).not.toHaveProperty('merchant');
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  },
);

it('marks the settings test so Android renders it with the app theme', async () => {
  await new NotificationService().sendImmediateTest();
  expect(schedule).toHaveBeenCalledWith(
    expect.objectContaining({
      content: expect.objectContaining({ data: { type: 'notification_test' } }),
    }),
  );
});

it('removes reminders with the old title when rescheduling', async () => {
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockResolvedValue([
    {
      identifier: 'legacy-generated-id',
      content: {
        title: 'A quick moment for your books',
        subtitle: null,
        body: '',
        categoryIdentifier: null,
        sound: null,
        data: {},
        threadIdentifier: null,
      },
      trigger: null,
    },
  ]);
  await new NotificationService().scheduleReminder('none', 8, 15);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
    'legacy-generated-id',
  );
});

it('cancels only reminders when their setting changes', async () => {
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockResolvedValue([
    {
      identifier: 'journal-reminder',
      content: {
        title: '',
        subtitle: null,
        body: '',
        categoryIdentifier: null,
        sound: null,
        data: { type: 'journal_reminder' },
        threadIdentifier: null,
      },
      trigger: null,
    },
    {
      identifier: 'sms-review:one',
      content: {
        title: '',
        subtitle: null,
        body: '',
        categoryIdentifier: null,
        sound: null,
        data: intent,
        threadIdentifier: null,
      },
      trigger: null,
    },
  ]);
  await new NotificationService().scheduleReminder('none', 8, 15);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('journal-reminder');
});

it('uses the active theme primary as the Android accent and falls back to the default', async () => {
  const os = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  try {
    const service = new NotificationService();
    service.setAccentColor('#7FD8B0');
    expect(ExpoNotificationTheme?.setAccentColor).toHaveBeenCalledWith('#7FD8B0');
    await service.sendImmediateTest();
    expect(schedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expect.objectContaining({ color: '#7FD8B0' }) }),
    );

    service.setAccentColor(undefined);
    expect(ExpoNotificationTheme?.setAccentColor).toHaveBeenLastCalledWith(null);
    await service.sendImmediateTest();
    expect(schedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: expect.objectContaining({ color: '#16734C' }) }),
    );
  } finally {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }
});
