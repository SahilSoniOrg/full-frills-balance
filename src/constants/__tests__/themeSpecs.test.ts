import {
  FontIds,
  FontSchemes,
  getThemeDefaultFontId,
  ThemeIds,
  ThemeSchemes,
  ThemeSpecs,
  type Theme,
  type ThemeId,
  type ThemeMode,
} from '@/src/constants/design-tokens';

// Every Theme key. The type check below fails if a role or base colour is added to Theme
// without being listed here.
const THEME_KEYS = [
  'primary',
  'primaryLight',
  'success',
  'successLight',
  'warning',
  'warningLight',
  'error',
  'errorLight',
  'asset',
  'assetLight',
  'liability',
  'equity',
  'income',
  'expense',
  'transfer',
  'background',
  'surface',
  'surfaceSecondary',
  'border',
  'text',
  'textSecondary',
  'textTertiary',
  'icon',
  'overlay',
  'divider',
  'pure',
  'pureInverse',
  'onPrimary',
  'onHighContrastSurface',
  'onLowContrastSurface',
  'selected',
  'selectedWash',
  'accentFill',
  'accentMedium',
  'accentStrong',
  'selectedBorder',
  'focusRing',
  'accentGlow',
  'borderSubtle',
  'borderHairline',
  'borderStrong',
  'surfaceMuted',
  'surfaceInset',
  'neutralFill',
  'onPrimaryLight',
  'onSuccessLight',
  'onWarningLight',
  'onErrorLight',
  'onAssetLight',
  'shadow',
  'selectionShadow',
  'selectionShadowSoft',
  'selectionEdgePeak',
  'selectionEdgeMid',
  'selectionBarSurface',
  'selectionBarChip',
] as const satisfies readonly (keyof Theme)[];

type MissingThemeKeys = Exclude<keyof Theme, (typeof THEME_KEYS)[number]>;
const allThemeKeysListed: [MissingThemeKeys] extends [never] ? true : false = true;

// Hex (#RRGGBB) or the rgba() form that withOpacity produces.
const COLOUR = /^(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, [\d.]+\))$/i;

const THEME_IDS = Object.values(ThemeIds) as ThemeId[];
const MODES: readonly ThemeMode[] = ['light', 'dark'];

describe('theme specs', () => {
  it('lists every Theme key', () => {
    expect(allThemeKeysListed).toBe(true);
  });

  it.each(THEME_IDS.flatMap(themeId => MODES.map(mode => [themeId, mode] as const)))(
    '%s %s resolves every key to a colour',
    (themeId, mode) => {
      const theme: Theme = ThemeSchemes[themeId][mode];

      expect(Object.keys(theme).sort()).toEqual([...THEME_KEYS].sort());
      for (const key of THEME_KEYS) {
        expect({ key, value: theme[key] }).toEqual({ key, value: expect.stringMatching(COLOUR) });
      }
    },
  );

  it.each(THEME_IDS)('%s arrives with a font that exists', themeId => {
    const { fontId } = ThemeSpecs[themeId];

    expect(Object.keys(FontSchemes)).toContain(fontId);
    expect(getThemeDefaultFontId(themeId)).toBe(fontId);
  });

  it.each([
    [ThemeIds.DEEP_SPACE, FontIds.DEEP_SPACE],
    [ThemeIds.IVY, FontIds.IVY],
    [ThemeIds.EDITORIAL, FontIds.EDITORIAL],
    [ThemeIds.GOLD_OBSIDIAN, FontIds.DEEP_SPACE],
  ])('%s defaults to font %s', (themeId, fontId) => {
    expect(getThemeDefaultFontId(themeId)).toBe(fontId);
  });
});
