import {
  getThemeColors,
  ThemeIds,
  type Theme,
  type ThemeId,
  type ThemeMode,
} from '../design-tokens';
import { getContrastRatio, getLuminance } from '@/src/design-system/colorMath';

const ratio = (foreground: string, background: string) =>
  getContrastRatio(getLuminance(foreground), getLuminance(background));

// Every theme must read cleanly at the token level in both modes.
// Components may still add `getReadableColor`, but tokens should not need it.
const TEXT_ROLES = [
  'text',
  'textSecondary',
  'textTertiary',
  'primary',
  'success',
  'warning',
  'error',
  'asset',
  'liability',
  'equity',
  'income',
  'expense',
  'transfer',
] as const satisfies readonly (keyof Theme)[];

const SURFACES = [
  'background',
  'surface',
  'surfaceSecondary',
] as const satisfies readonly (keyof Theme)[];

// Ink drawn on its own soft tint (badges, toasts, chips, calculator keys).
// Each ink is a derived `on*Light` role, so the pair is readable by construction.
const TINT_PAIRS = [
  ['onPrimaryLight', 'primaryLight'],
  ['onSuccessLight', 'successLight'],
  ['onErrorLight', 'errorLight'],
  ['onWarningLight', 'warningLight'],
  ['onAssetLight', 'assetLight'],
] as const satisfies readonly (readonly [keyof Theme, keyof Theme])[];

const THEME_IDS = Object.values(ThemeIds) as ThemeId[];
const MODES = ['light', 'dark'] as const satisfies readonly ThemeMode[];
const THEME_MODES = THEME_IDS.flatMap(themeId => MODES.map(mode => [themeId, mode] as const));

describe.each(THEME_MODES)('%s %s contrast', (themeId, mode) => {
  const theme = getThemeColors(themeId, mode);

  it.each(TEXT_ROLES.flatMap(role => SURFACES.map(surface => [role, surface] as const)))(
    '%s on %s meets 4.5:1',
    (role, surface) => {
      expect(ratio(theme[role], theme[surface])).toBeGreaterThanOrEqual(4.5);
    },
  );

  for (const [ink, tint] of TINT_PAIRS) {
    it(`${ink} on ${tint} meets 4.5:1`, () => {
      expect(ratio(theme[ink], theme[tint])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('keeps onPrimary readable on primary fills', () => {
    expect(ratio(theme.onPrimary, theme.primary)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the focus ring visible against every surface (non-text, 3:1)', () => {
    for (const surface of SURFACES) {
      expect(ratio(theme.focusRing, theme[surface])).toBeGreaterThanOrEqual(3);
    }
  });

  for (const [, tint] of TINT_PAIRS) {
    // Light tints must be pale fills, not dark patches on a light page (and vice versa).
    it(`${tint} sits on the same side of the ramp as the surface`, () => {
      const luminance = getLuminance(theme[tint]);
      if (mode === 'light') expect(luminance).toBeGreaterThan(0.7);
      else expect(luminance).toBeLessThan(0.1);
    });
  }

  it('keeps surface roles distinct from background', () => {
    expect(theme.surface).not.toBe(theme.background);
    expect(theme.surfaceSecondary).not.toBe(theme.surface);
    expect(theme.surfaceSecondary).not.toBe(theme.background);
  });

  if (mode === 'dark') {
    it('keeps dark surface elevation ladder rising in luminance', () => {
      expect(getLuminance(theme.background)).toBeLessThan(getLuminance(theme.surface));
      expect(getLuminance(theme.surface)).toBeLessThan(getLuminance(theme.surfaceMuted));
      expect(getLuminance(theme.surfaceMuted)).toBeLessThan(getLuminance(theme.surfaceInset));
      expect(getLuminance(theme.surfaceInset)).toBeLessThan(getLuminance(theme.surfaceSecondary));
    });

    it('keeps dark border above elevated surfaceSecondary', () => {
      expect(theme.border).not.toBe(theme.surfaceSecondary);
      expect(getLuminance(theme.border)).toBeGreaterThan(getLuminance(theme.surfaceSecondary));
    });
  }

  it('keeps border contrast monotonically increasing through borderStrong', () => {
    const subtleRatio = ratio(theme.borderSubtle, theme.surface);
    const hairlineRatio = ratio(theme.borderHairline, theme.surface);
    const borderRatio = ratio(theme.border, theme.surface);
    const strongRatio = ratio(theme.borderStrong, theme.surface);

    expect(subtleRatio).toBeLessThan(hairlineRatio);
    expect(hairlineRatio).toBeLessThan(borderRatio);
    expect(strongRatio).toBeGreaterThan(borderRatio);
  });
});
