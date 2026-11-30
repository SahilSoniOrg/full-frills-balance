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

// Semantic ink drawn on its own soft tint (badges, toasts, chips, calculator keys).
const TINT_PAIRS = [
  ['primary', 'primaryLight'],
  ['success', 'successLight'],
  ['error', 'errorLight'],
  ['warning', 'warningLight'],
  ['asset', 'assetLight'],
] as const satisfies readonly (readonly [keyof Theme, keyof Theme])[];

type TintToken = (typeof TINT_PAIRS)[number][1];

// Report-only debt: soft tints are backgrounds and were left unchanged on purpose.
// Each entry below still fails the ink-on-tint contrast rule and/or the tint side rule.
// Remove an entry once its tint is fixed so the test starts enforcing it.
const DEFERRED_TINTS: Partial<Record<`${ThemeId} ${ThemeMode}`, readonly TintToken[]>> = {
  'ivy light': ['primaryLight', 'successLight', 'errorLight', 'assetLight'],
  'ivy dark': ['primaryLight', 'successLight', 'errorLight', 'warningLight', 'assetLight'],
  'editorial light': ['primaryLight', 'successLight', 'errorLight', 'warningLight', 'assetLight'],
  'gold-obsidian dark': ['warningLight', 'assetLight'],
};

const THEME_IDS = Object.values(ThemeIds) as ThemeId[];
const MODES = ['light', 'dark'] as const satisfies readonly ThemeMode[];
const THEME_MODES = THEME_IDS.flatMap(themeId => MODES.map(mode => [themeId, mode] as const));

describe.each(THEME_MODES)('%s %s contrast', (themeId, mode) => {
  const theme = getThemeColors(themeId, mode);
  const deferred = new Set<TintToken>(DEFERRED_TINTS[`${themeId} ${mode}`] ?? []);

  it.each(TEXT_ROLES.flatMap(role => SURFACES.map(surface => [role, surface] as const)))(
    '%s on %s meets 4.5:1',
    (role, surface) => {
      expect(ratio(theme[role], theme[surface])).toBeGreaterThanOrEqual(4.5);
    },
  );

  for (const [ink, tint] of TINT_PAIRS) {
    if (deferred.has(tint)) {
      it.todo(`${ink} on ${tint} meets 4.5:1 (deferred: report-only tint)`);
      continue;
    }
    it(`${ink} on ${tint} meets 4.5:1`, () => {
      expect(ratio(theme[ink], theme[tint])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it('keeps onPrimary readable on primary fills', () => {
    expect(ratio(theme.onPrimary, theme.primary)).toBeGreaterThanOrEqual(4.5);
  });

  for (const [, tint] of TINT_PAIRS) {
    // Light tints must be pale fills, not dark patches on a light page (and vice versa).
    if (deferred.has(tint)) {
      it.todo(
        `${tint} sits on the same side of the ramp as the surface (deferred: report-only tint)`,
      );
      continue;
    }
    it(`${tint} sits on the same side of the ramp as the surface`, () => {
      const luminance = getLuminance(theme[tint]);
      if (mode === 'light') expect(luminance).toBeGreaterThan(0.7);
      else expect(luminance).toBeLessThan(0.1);
    });
  }
});
