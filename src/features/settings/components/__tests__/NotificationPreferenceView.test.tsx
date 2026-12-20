import { fireEvent, render, screen } from '@/src/testing/render';
import { NotificationPreferenceView } from '../NotificationPreferenceView';

jest.mock('@/src/components/filters/DateTimePickerModal', () => ({
  DateTimePickerModal: ({
    visible,
    showWeekdayPicker,
  }: {
    visible: boolean;
    showWeekdayPicker: boolean;
  }) => {
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return visible ? <Text>{showWeekdayPicker ? 'Weekly picker' : 'Daily picker'}</Text> : null;
  },
}));

const props = {
  hour: 14,
  minute: 30,
  weekday: 2,
  onUpdateCadence: jest.fn(),
  onUpdateTime: jest.fn(),
  onSendTest: jest.fn(),
};

it('disables the time row and hides the test action when reminders are off', () => {
  render(<NotificationPreferenceView {...props} cadence="none" />);
  expect(screen.getByRole('button', { name: /Reminder time/ })).toBeDisabled();
  expect(screen.queryByText(/Send Test Notification/)).toBeNull();
});

it.each(['daily', 'weekly'] as const)(
  'opens the %s picker and sends a test on request',
  cadence => {
    render(<NotificationPreferenceView {...props} cadence={cadence} />);
    fireEvent.press(screen.getByText(/Send Test Notification/));
    expect(props.onSendTest).toHaveBeenCalled();
    fireEvent.press(screen.getByText('Reminder time'));
    expect(screen.getByText(cadence === 'weekly' ? 'Weekly picker' : 'Daily picker')).toBeTruthy();
  },
);
