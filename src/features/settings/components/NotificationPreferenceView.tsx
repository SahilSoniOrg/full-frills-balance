import { ListRow, Icon, AppButton, AppSegmentedControl, ListGroup } from '@/src/components/core';
import { DateTimePickerModal } from '@/src/components/filters/DateTimePickerModal';
import { AppConfig } from '@/src/constants';
import { Box } from '@/src/design-system';
import { NotificationCadence } from '@/src/services/notification/NotificationService';
import dayjs from 'dayjs';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { formatClockTime } from '@/src/utils/dateFormatting';
import { useState } from 'react';

interface NotificationPreferenceViewProps {
  cadence: NotificationCadence;
  hour: number;
  minute: number;
  weekday: number;
  onUpdateCadence: (cadence: NotificationCadence) => Promise<void>;
  onUpdateTime: (hour: number, minute: number, weekday?: number) => Promise<void>;
  onSendTest: () => void;
}

export const NotificationPreferenceView = ({
  cadence,
  hour,
  minute,
  weekday,
  onUpdateCadence,
  onUpdateTime,
  onSendTest,
}: NotificationPreferenceViewProps) => {
  const { resolvedHourCycle } = useHourCyclePrefs();

  const [showTimePicker, setShowTimePicker] = useState(false);

  const options = [
    { id: 'none', label: AppConfig.strings.settings.notifications.none },
    { id: 'daily', label: AppConfig.strings.settings.notifications.daily },
    { id: 'weekly', label: AppConfig.strings.settings.notifications.weekly },
  ] as const;

  const handleSelectTime = async (_dateStr: string, timeStr: string, selectedWeekday?: number) => {
    const [h, m] = timeStr.split(':').map(Number);
    await onUpdateTime(h, m, selectedWeekday);
    setShowTimePicker(false);
  };

  const formattedTime = dayjs().hour(hour).minute(minute).format('HH:mm');
  const displayTime = formatClockTime(dayjs().hour(hour).minute(minute), resolvedHourCycle);

  return (
    <>
      <ListGroup variant="plain">
        <ListRow
          focusId="notifications"
          icon={Icon.Notifications}
          title={AppConfig.strings.settings.notifications.title}
          subtitle={AppConfig.strings.settings.notifications.description}
        >
          <AppSegmentedControl
            options={options}
            value={cadence}
            onChange={onUpdateCadence}
            flex
            size="md"
          />
        </ListRow>
        <ListRow
          icon={Icon.Clock}
          title="Reminder time"
          disabled={cadence === 'none'}
          trailing={<ListRow.Value>{displayTime}</ListRow.Value>}
          onPress={() => setShowTimePicker(true)}
        />
        {cadence !== 'none' && (
          <Box paddingHorizontal="md" paddingVertical="sm">
            <AppButton variant="outline" size="md" onPress={onSendTest}>
              Send Test Notification (Now)
            </AppButton>
          </Box>
        )}
      </ListGroup>
      <DateTimePickerModal
        visible={showTimePicker}
        date={dayjs().format('YYYY-MM-DD')}
        time={formattedTime}
        weekday={weekday}
        showWeekdayPicker={cadence === 'weekly'}
        onClose={() => setShowTimePicker(false)}
        onSelect={handleSelectTime}
        hideDate
      />
    </>
  );
};
