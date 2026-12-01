import { FilterChipButton } from '@/src/components/core/FilterChipButton';
import { AppIcon } from '@/src/components/core/AppIcon';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { ThemeIds, getThemeColors } from '@/src/constants/design-tokens';
import { Icon } from '@/src/types/domainIcons';
import { render } from '@/src/testing/render';
import { StyleSheet, Text, View } from 'react-native';

describe('FilterChipButton', () => {
  it('prefers leading over icon', () => {
    const { UNSAFE_queryByType, getByTestId } = render(
      <FilterChipButton
        label="Cash"
        icon={Icon.Wallet}
        leading={
          <View testID="custom-leading">
            <Text>L</Text>
          </View>
        }
        onPress={jest.fn()}
      />,
    );

    expect(getByTestId('custom-leading')).toBeTruthy();
    expect(UNSAFE_queryByType(AppIcon)).toBeNull();
  });

  it('tints the caption with tone while keeping the label neutral', () => {
    const theme = getThemeColors(ThemeIds.DEEP_SPACE, 'light');
    const { getByText } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <FilterChipButton label="Dad" caption="INR 200.00" tone="income" onPress={jest.fn()} />
      </ThemeOverride>,
    );

    expect(StyleSheet.flatten(getByText('Dad').props.style)).toEqual(
      expect.objectContaining({ color: theme.text }),
    );
    expect(StyleSheet.flatten(getByText('INR 200.00').props.style)).toEqual(
      expect.objectContaining({ color: theme.income }),
    );
  });
});
