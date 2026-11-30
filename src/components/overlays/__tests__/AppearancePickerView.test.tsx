import { Icon } from '@/src/components/core';
import { AppearancePickerView } from '@/src/components/overlays/AppearancePickerView';
import { ACCOUNT_COLOR_PALETTE, ThemeIds, ThemeSchemes } from '@/src/constants';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { getContrastRatio, getLuminance } from '@/src/design-system/colorMath';
import { fireEvent, render } from '@/src/testing/render';

describe('AppearancePickerView', () => {
  it('saves both icon and color from Done', () => {
    const onSave = jest.fn();
    const { getByText, getByLabelText } = render(
      <AppearancePickerView
        mode="both"
        selectedIcon={Icon.Wallet}
        selectedColor=""
        onClose={jest.fn()}
        onSave={onSave}
      />,
    );

    fireEvent.press(getByLabelText(`Select icon ${Icon.Bank}`));
    fireEvent.press(getByText('Done'));

    expect(onSave).toHaveBeenCalledWith({ icon: Icon.Bank, color: '' });
  });

  it('selects an icon in icon-only mode and closes', async () => {
    const onIconSelect = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();
    const { getByLabelText } = render(
      <AppearancePickerView
        mode="icon"
        selectedIcon={Icon.Wallet}
        onClose={onClose}
        onIconSelect={onIconSelect}
      />,
    );

    fireEvent.press(getByLabelText(`Select icon ${Icon.Bank}`));
    await Promise.resolve();

    expect(onIconSelect).toHaveBeenCalledWith(Icon.Bank);
    expect(onClose).toHaveBeenCalled();
  });

  it('uses onContrast for the selected color swatch checkmark rather than theme.background', () => {
    const selectedColor = ACCOUNT_COLOR_PALETTE[0];
    const theme = ThemeSchemes[ThemeIds.DEEP_SPACE].light;
    const { UNSAFE_getAllByProps } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <AppearancePickerView
          mode="color"
          selectedColor={selectedColor}
          onClose={jest.fn()}
          onColorSelect={jest.fn()}
        />
      </ThemeOverride>,
    );

    const checkIcon = UNSAFE_getAllByProps({ name: Icon.Check })[0];
    expect(checkIcon.props.color).not.toBe(theme.background);
    expect(
      getContrastRatio(getLuminance(checkIcon.props.color), getLuminance(selectedColor)),
    ).toBeGreaterThanOrEqual(4.5);
  });
});
