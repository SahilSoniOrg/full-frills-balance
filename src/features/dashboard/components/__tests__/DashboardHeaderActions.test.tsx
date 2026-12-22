import { fireEvent, render, screen } from '@/src/testing/render';
import { DashboardHeaderActions } from '../DashboardHeaderActions';

describe('DashboardHeaderActions', () => {
  it('announces pending transaction and review task counts', () => {
    render(
      <DashboardHeaderActions
        onSearchPress={jest.fn()}
        onReviewPress={jest.fn()}
        insightCount={3}
        onSmsPress={jest.fn()}
        unreadSmsCount={2}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'View transaction inbox, 2 items need review' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Needs attention, 3 tasks' })).toBeTruthy();
  });

  it('keeps concise labels when there are no unread items', () => {
    const onSmsPress = jest.fn();
    render(
      <DashboardHeaderActions
        onSearchPress={jest.fn()}
        onReviewPress={jest.fn()}
        insightCount={0}
        onSmsPress={onSmsPress}
        unreadSmsCount={0}
      />,
    );

    const inbox = screen.getByRole('button', { name: 'View transaction inbox' });
    expect(inbox).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Needs attention' })).toBeTruthy();
    fireEvent.press(inbox);
    expect(onSmsPress).toHaveBeenCalledTimes(1);
  });
});
