import { ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { ThemeSelectorView } from '@/src/features/settings/components/ThemeSelectorView';
import { render, screen } from '@/src/testing/render';
import { StyleSheet } from 'react-native';

function backgroundsWithin(tile: ReturnType<typeof screen.getByRole>) {
  return tile
    .findAll(
      node =>
        typeof node.type === 'string' &&
        StyleSheet.flatten(node.props.style)?.backgroundColor !== undefined,
    )
    .map(node => StyleSheet.flatten(node.props.style).backgroundColor);
}

describe('ThemeSelectorView', () => {
  it('paints the selected tile with the active mode primary tint, not the light one', () => {
    render(
      <ThemeOverride mode="dark">
        <ThemeSelectorView themeId={ThemeIds.DEEP_SPACE} setThemeId={jest.fn()} />
      </ThemeOverride>,
    );

    const selectedTile = screen.getByRole('button', { selected: true });
    const { dark, light } = ThemeSchemes[ThemeIds.DEEP_SPACE];

    expect(dark.primaryLight).not.toBe(light.primaryLight);
    expect(backgroundsWithin(selectedTile)).toContain(dark.primaryLight);
    expect(backgroundsWithin(selectedTile)).not.toContain(light.primaryLight);
  });
});
