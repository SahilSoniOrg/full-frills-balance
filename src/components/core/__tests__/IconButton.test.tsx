import { AppIcon } from '@/src/components/core/AppIcon';
import { ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { getContrastRatio, getLuminance } from '@/src/design-system/colorMath';
import { IconButton } from '../IconButton';
import { Icon } from '@/src/types/domainIcons';
import { fireEvent, render } from '@/src/testing/render';

const ratio = (fg: string, bg: string) => getContrastRatio(getLuminance(fg), getLuminance(bg));

describe('IconButton accessibility', () => {
  it('honors an explicit checkbox role and mixed selection state', () => {
    const { getByRole } = render(
      <IconButton
        name={Icon.MinusSquare}
        accessibilityRole="checkbox"
        accessibilityLabel="Select all"
        accessibilityState={{ checked: 'mixed' }}
      />,
    );
    expect(getByRole('checkbox', { name: 'Select all' }).props.accessibilityState.checked).toBe(
      'mixed',
    );
  });
  it('announces the supplied expansion state while retaining its press action', () => {
    const onPress = jest.fn();
    const { getByRole } = render(
      <IconButton
        name={Icon.ChevronUp}
        accessibilityLabel="Collapse sub-accounts"
        accessibilityState={{ expanded: true }}
        onPress={onPress}
      />,
    );
    const button = getByRole('button', { name: 'Collapse sub-accounts' });
    expect(button.props.accessibilityState.expanded).toBe(true);
    fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('preserves expansion state when disabled and prevents the action', () => {
    const onPress = jest.fn();
    const { getByRole } = render(
      <IconButton
        name={Icon.ChevronRight}
        accessibilityLabel="Expand sub-accounts"
        accessibilityState={{ expanded: false }}
        disabled
        onPress={onPress}
      />,
    );
    const button = getByRole('button', { name: 'Expand sub-accounts' });
    expect(button.props.accessibilityState).toMatchObject({ expanded: false, disabled: true });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it.each([
    ['light', ThemeIds.DEEP_SPACE],
    ['dark', ThemeIds.DEEP_SPACE],
    ['light', ThemeIds.GOLD_OBSIDIAN],
    ['dark', ThemeIds.GOLD_OBSIDIAN],
  ] as const)(
    'uses contrast-resolved ink instead of pureInverse for error and success in %s %s',
    (mode, themeId) => {
      const theme = ThemeSchemes[themeId][mode];
      const { UNSAFE_getAllByType } = render(
        <ThemeOverride mode={mode} themeId={themeId}>
          <IconButton name={Icon.Delete} variant="error" accessibilityLabel="Delete" />
          <IconButton name={Icon.Check} variant="success" accessibilityLabel="Confirm" />
        </ThemeOverride>,
      );

      const [errorIcon, successIcon] = UNSAFE_getAllByType(AppIcon);

      expect(errorIcon.props.color).not.toBe(theme.pureInverse);
      expect(ratio(errorIcon.props.color, theme.error)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(successIcon.props.color, theme.success)).toBeGreaterThanOrEqual(4.3);
    },
  );
});
