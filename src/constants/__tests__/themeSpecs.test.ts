import {
  DEFAULT_ELEVATION_SPECS,
  type ElevationKey,
  ElevationLevels,
  FontIds,
  FontSchemes,
  getElevationStyle,
  getThemeCatalog,
  getThemeDefaultFontId,
  getThemeDesign,
  isThemeId,
  parseThemeId,
  resolveThemeDesign,
  Shape,
  Spacing,
  ThemeIds,
  ThemeSchemes,
  ThemeSpecs,
  type Theme,
  type ThemeId,
  type ThemeMode,
} from '@/src/constants/design-tokens';
import { UI_STRINGS } from '@/src/constants/copy/ui-strings';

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

  it('derives an ordered catalog covering every ThemeId and copy entry', () => {
    const catalog = getThemeCatalog();
    expect(catalog.map(entry => entry.id).sort()).toEqual([...THEME_IDS].sort());
    for (let i = 1; i < catalog.length; i++) {
      expect(catalog[i].order).toBeGreaterThanOrEqual(catalog[i - 1].order);
    }
    for (const entry of catalog) {
      expect(entry.fontId).toBe(ThemeSpecs[entry.id].fontId);
      expect(UI_STRINGS.settings.appearance.themes[entry.id].label.length).toBeGreaterThan(0);
      expect(UI_STRINGS.settings.appearance.themes[entry.id].desc.length).toBeGreaterThan(0);
    }
  });

  it('validates and parses only known ThemeIds from the catalog', () => {
    for (const id of THEME_IDS) {
      expect(isThemeId(id)).toBe(true);
      expect(parseThemeId(id)).toBe(id);
    }
    for (const bad of ['unknown-theme', '', null, undefined, 42, 'DEEP_SPACE']) {
      expect(isThemeId(bad)).toBe(false);
      expect(parseThemeId(bad)).toBeUndefined();
    }
  });

  it.each(Object.keys(ElevationLevels) as ElevationKey[])(
    'getElevationStyle(%s) returns complete cross-platform shadow props',
    level => {
      const theme = ThemeSchemes[ThemeIds.DEEP_SPACE].light;
      const style = getElevationStyle(theme, level);

      expect(typeof style.elevation).toBe('number');
      expect(typeof style.boxShadow).toBe('string');
      expect(typeof style.shadowColor).toBe('string');
      expect(style.shadowOffset).toEqual({ width: 0, height: expect.any(Number) });
      expect(typeof style.shadowOpacity).toBe('number');
      expect(typeof style.shadowRadius).toBe('number');

      if (level === 'none') {
        expect(style).toEqual({
          elevation: 0,
          boxShadow: 'none',
          shadowColor: 'transparent',
          shadowOffset: { width: 0, height: 0 },
          shadowOpacity: 0,
          shadowRadius: 0,
        });
      } else {
        expect(style.elevation).toBeGreaterThan(0);
        expect(style.shadowColor).toBe(theme.shadow);
        expect(style.shadowOffset.height).toBeGreaterThan(0);
        expect(style.shadowOpacity).toBeGreaterThan(0);
        expect(style.shadowRadius).toBeGreaterThan(0);
        expect(style.boxShadow).not.toBe('none');
      }
    },
  );

  it('resolves non-color ThemeSpec overrides and defaults cleanly to globals', () => {
    expect(getThemeDesign(ThemeIds.DEEP_SPACE)).toEqual({
      radius: Shape.radius,
      spacing: Spacing,
      spacingDensity: 1,
      elevation: DEFAULT_ELEVATION_SPECS,
    });

    const custom = resolveThemeDesign({
      tokens: {
        radius: { lg: 12, xxl: 18 },
        spacingDensity: 1.25,
        spacing: { md: 16 },
        elevation: { md: { elevation: 5, radius: 6 } },
      },
    });

    expect(custom.radius.lg).toBe(12);
    expect(custom.radius.xxl).toBe(18);
    expect(custom.radius.sm).toBe(Shape.radius.sm);
    expect(custom.spacingDensity).toBe(1.25);
    expect(custom.spacing.none).toBe(0);
    expect(custom.spacing.full).toBe(Spacing.full);
    expect(custom.spacing.sm).toBe(Math.round(Spacing.sm * 1.25));
    expect(custom.spacing.md).toBe(16);
    expect(custom.elevation.md).toEqual({
      ...DEFAULT_ELEVATION_SPECS.md,
      elevation: 5,
      radius: 6,
    });
    expect(custom.elevation.sm).toEqual(DEFAULT_ELEVATION_SPECS.sm);
  });
});
