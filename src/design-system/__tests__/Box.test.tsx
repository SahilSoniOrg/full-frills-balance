import { getElevationStyle, ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { Box } from '@/src/design-system/Box';
import { render, screen } from '@/src/testing/render';
import { StyleSheet } from 'react-native';

describe('Box', () => {
  it('supports the padding props used by the removed Inset wrapper', () => {
    render(
      <Box testID="padded-box" paddingHorizontal="md" paddingVertical="sm">
        child
      </Box>,
    );

    expect(screen.getByTestId('padded-box').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          paddingHorizontal: expect.any(Number),
          paddingVertical: expect.any(Number),
        }),
      ]),
    );
  });

  it('applies cross-platform elevation styles when shadow prop is set', () => {
    render(
      <Box testID="shadow-box" shadow="md">
        elevated
      </Box>,
    );

    const style = StyleSheet.flatten(screen.getByTestId('shadow-box').props.style);
    expect(style).toMatchObject(getElevationStyle(ThemeSchemes[ThemeIds.DEEP_SPACE].light, 'md'));
  });
});
