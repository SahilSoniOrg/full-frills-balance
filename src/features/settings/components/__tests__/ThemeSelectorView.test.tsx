import { AppConfig } from '@/src/constants/app-config';
import { getThemeCatalog, ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { ThemeSelectorView } from '@/src/features/settings/components/ThemeSelectorView';
import { fireEvent, render, screen } from '@/src/testing/render';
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

  it('renders every catalog theme with paired light and dark preview swatches', () => {
    const setThemeId = jest.fn();
    render(
      <ThemeOverride mode="light">
        <ThemeSelectorView themeId={ThemeIds.DEEP_SPACE} setThemeId={setThemeId} />
      </ThemeOverride>,
    );

    const catalog = getThemeCatalog();
    const tiles = screen.getAllByRole('button');
    expect(tiles).toHaveLength(catalog.length);

    for (const entry of catalog) {
      const copy = AppConfig.strings.settings.appearance.themes[entry.id];
      expect(screen.getByText(copy.label)).toBeTruthy();

      const lightPreview = screen.getByTestId(`theme-preview-${entry.id}-light`);
      const darkPreview = screen.getByTestId(`theme-preview-${entry.id}-dark`);
      const { light, dark } = ThemeSchemes[entry.id];

      expect(backgroundsWithin(lightPreview)).toEqual(
        expect.arrayContaining([light.background, light.surface, light.primary]),
      );
      expect(backgroundsWithin(darkPreview)).toEqual(
        expect.arrayContaining([dark.background, dark.surface, dark.primary]),
      );
    }

    fireEvent.press(
      screen.getByText(AppConfig.strings.settings.appearance.themes[ThemeIds.IVY].label),
    );
    expect(setThemeId).toHaveBeenCalledWith(ThemeIds.IVY);
  });
});
