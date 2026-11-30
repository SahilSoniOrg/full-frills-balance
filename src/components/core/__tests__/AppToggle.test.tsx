import { AppToggle } from '@/src/components/core/AppToggle';
import { getElevationStyle, ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { withOpacity } from '@/src/design-system/colorMath';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { fireEvent, render, screen } from '@/src/testing/render';
import { Animated, StyleSheet } from 'react-native';

jest.mock('@/src/hooks/use-reduced-motion', () => ({
  useReducedMotion: jest.fn(() => false),
}));

describe('AppToggle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useReducedMotion).mockReturnValue(false);
  });

  it('exposes switch state and toggles through its public control', () => {
    const onValueChange = jest.fn();

    render(
      <AppToggle value={false} onValueChange={onValueChange} accessibilityLabel="Enable feature" />,
    );

    const toggle = screen.getByRole('switch', { name: 'Enable feature' });
    expect(toggle.props.accessibilityState).toEqual({ checked: false, disabled: false });

    fireEvent.press(toggle);

    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('does not start the spring when reduced motion is enabled', () => {
    jest.mocked(useReducedMotion).mockReturnValue(true);
    const spring = jest.spyOn(Animated, 'spring');
    const { rerender } = render(
      <AppToggle value={false} onValueChange={jest.fn()} accessibilityLabel="Feature" />,
    );

    spring.mockClear();
    rerender(<AppToggle value={true} onValueChange={jest.fn()} accessibilityLabel="Feature" />);

    expect(spring).not.toHaveBeenCalled();
    spring.mockRestore();
  });

  it('uses onPrimary for the on-state knob and textSecondary for the off-state knob', () => {
    jest.mocked(useReducedMotion).mockReturnValue(true);
    const theme = ThemeSchemes[ThemeIds.DEEP_SPACE].dark;
    const { rerender } = render(
      <ThemeOverride mode="dark" themeId={ThemeIds.DEEP_SPACE}>
        <AppToggle value={true} onValueChange={jest.fn()} accessibilityLabel="Dark switch" />
      </ThemeOverride>,
    );

    const switchEl = screen.getByRole('switch', { name: 'Dark switch' });
    const getKnobColor = () => {
      const animatedViews = switchEl.findAllByType(Animated.View);
      const knob = animatedViews[1];
      const bg = StyleSheet.flatten(knob.props.style).backgroundColor as unknown as {
        __getValue?: () => string;
      };
      return typeof bg === 'string' ? bg : bg.__getValue?.();
    };

    expect(getKnobColor()).toBe(withOpacity(theme.onPrimary, 1));
    expect(getKnobColor()).not.toBe(withOpacity(theme.pureInverse, 1));
    expect(StyleSheet.flatten(switchEl.findAllByType(Animated.View)[1].props.style)).toMatchObject(
      getElevationStyle(theme, 'sm'),
    );

    rerender(
      <ThemeOverride mode="dark" themeId={ThemeIds.DEEP_SPACE}>
        <AppToggle value={false} onValueChange={jest.fn()} accessibilityLabel="Dark switch" />
      </ThemeOverride>,
    );

    expect(getKnobColor()).toBe(withOpacity(theme.textSecondary, 1));
  });
});
