import { AppTabs } from '@/src/components/core/AppTabs';
import { Spacing } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { triggerPressHaptic } from '@/src/design-system/haptics';
import { fireEvent, render, screen } from '@/src/testing/render';
import { ScrollView, StyleSheet } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { getLayoutPath } from '@/src/testing/layoutAssertions';

jest.mock('@/src/design-system/haptics', () => ({
  triggerPressHaptic: jest.fn(),
}));

jest.mock('@/src/hooks/use-reduced-motion', () => ({
  useReducedMotion: jest.fn(() => false),
}));

const OPTIONS = [
  { id: 'budgets', label: 'Budgets' },
  { id: 'bills', label: 'Bills' },
] as const;

describe('AppTabs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useReducedMotion).mockReturnValue(false);
  });

  it('renders tabs and calls onChange with selection haptic when selection changes', () => {
    const onChange = jest.fn();
    render(<AppTabs options={OPTIONS} value="budgets" onChange={onChange} testID="commitments" />);

    fireEvent.press(screen.getByTestId('commitments-item-bills'));

    expect(triggerPressHaptic).toHaveBeenCalledWith('selection');
    expect(onChange).toHaveBeenCalledWith('bills');
  });

  it('keeps tab text geometry stable as the active tab changes', () => {
    const view = render(<AppTabs options={OPTIONS} value="budgets" onChange={jest.fn()} />);
    const budgets = getLayoutPath(view.getByText('Budgets'));
    const bills = getLayoutPath(view.getByText('Bills'));
    view.rerender(<AppTabs options={OPTIONS} value="bills" onChange={jest.fn()} />);
    expect(getLayoutPath(view.getByText('Budgets'))).toEqual(budgets);
    expect(getLayoutPath(view.getByText('Bills'))).toEqual(bills);
  });

  it('does not haptic or onChange when pressing the selected tab', () => {
    const onChange = jest.fn();
    render(<AppTabs options={OPTIONS} value="budgets" onChange={onChange} testID="commitments" />);

    fireEvent.press(screen.getByTestId('commitments-item-budgets'));

    expect(triggerPressHaptic).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows the underline indicator after layout', () => {
    render(<AppTabs options={OPTIONS} value="budgets" onChange={jest.fn()} testID="commitments" />);

    fireEvent(screen.getByTestId('commitments-item-budgets'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 80, height: 40 } },
    });

    expect(screen.getByTestId('commitments-indicator')).toBeTruthy();
  });

  it('scrolls the selected tab into view after layout', () => {
    const scrollTo = jest.fn();
    const scrollToSpy = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);

    render(<AppTabs options={OPTIONS} value="bills" onChange={jest.fn()} testID="commitments" />);

    fireEvent(screen.getByTestId('commitments-scroll'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 44 } },
    });
    fireEvent(screen.getByTestId('commitments-item-bills'), 'layout', {
      nativeEvent: { layout: { x: 120, y: 0, width: 80, height: 40 } },
    });

    const tabLeftInContent = Spacing.lg + 120;
    const centeredOffset = tabLeftInContent - (200 - 80) / 2;
    expect(scrollTo).toHaveBeenCalledWith({
      x: Math.max(0, centeredOffset),
      animated: true,
    });

    scrollToSpy.mockRestore();
  });

  it('scrolls without animation when reduce motion is enabled', () => {
    jest.mocked(useReducedMotion).mockReturnValue(true);
    const scrollTo = jest.fn();
    const scrollToSpy = jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);

    render(<AppTabs options={OPTIONS} value="bills" onChange={jest.fn()} testID="commitments" />);

    fireEvent(screen.getByTestId('commitments-scroll'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 44 } },
    });
    fireEvent(screen.getByTestId('commitments-item-bills'), 'layout', {
      nativeEvent: { layout: { x: 120, y: 0, width: 80, height: 40 } },
    });

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ animated: false }));

    scrollToSpy.mockRestore();
  });

  it('interpolates the pageProgress indicator piecewise across three tabs', () => {
    const threeOptions = [
      { id: 'accounts', label: 'Accounts', pageIndex: 1 },
      { id: 'categories', label: 'Categories', pageIndex: 2 },
      { id: 'people', label: 'People', pageIndex: 3 },
    ] as const;

    function ThreeTabHarness({ progress }: { progress: number }) {
      const pageProgress = useSharedValue(progress);
      return (
        <AppTabs
          options={threeOptions}
          value="categories"
          onChange={jest.fn()}
          pageProgress={pageProgress}
          testID="accounts-group"
        />
      );
    }

    render(<ThreeTabHarness progress={2} />);
    fireEvent(screen.getByTestId('accounts-group-item-accounts'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 80, height: 40 } },
    });
    fireEvent(screen.getByTestId('accounts-group-item-categories'), 'layout', {
      nativeEvent: { layout: { x: 88, y: 0, width: 120, height: 40 } },
    });
    fireEvent(screen.getByTestId('accounts-group-item-people'), 'layout', {
      nativeEvent: { layout: { x: 216, y: 0, width: 70, height: 40 } },
    });

    const indicatorStyle = StyleSheet.flatten(
      screen.getByTestId('accounts-group-indicator').props.style,
    );
    expect(indicatorStyle?.width).toBe(120);
    expect(indicatorStyle?.transform).toEqual([{ translateX: 88 }]);
  });
});
