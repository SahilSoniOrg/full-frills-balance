import {
  getCategoricalColors,
  ThemeIds,
  ThemeSchemes,
  type CategoricalColors,
  type ThemeId,
  type ThemeMode,
} from '@/src/constants/design-tokens';
import { getContrastRatio, getLuminance } from '@/src/design-system/colorMath';

const SERIES_COUNT = 8;
// Categories need the same graphical-object contrast as chart marks (WCAG 1.4.11).
const MIN_GRAPHIC_CONTRAST = 3;
// CIE76 ΔE between any two series colours. The shipped palettes bottom out near 20; 15 keeps
// a margin for a future retune while still rejecting near-duplicates, which sit under ~10.
const MIN_PAIRWISE_DELTA_E = 15;
// The first four slots are the ones most categories land on, so they stay clear of the
// semantic good/bad colours. Measured against the mode's income, expense, error, success and warning.
const MIN_FIRST_SLOT_SEMANTIC_DELTA_E = 15;
const FIRST_SLOTS = 4;

const COLOUR = /^#[0-9a-f]{6}$/i;

const THEME_IDS = Object.values(ThemeIds) as ThemeId[];
const MODES: readonly ThemeMode[] = ['light', 'dark'];
const THEME_MODES = THEME_IDS.flatMap(themeId => MODES.map(mode => [themeId, mode] as const));

type Lab = [number, number, number];

// sRGB hex -> CIE L*a*b* (D65). Only used to measure distance between palette colours.
function toLab(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map(offset => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE76(a: string, b: string): number {
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function minPairwiseDeltaE(palette: CategoricalColors): number {
  let min = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i++) {
    for (let j = i + 1; j < palette.length; j++) {
      min = Math.min(min, deltaE76(palette[i], palette[j]));
    }
  }
  return min;
}

describe('categorical palette', () => {
  it.each(THEME_MODES)('%s %s defines eight valid hex series colours', (themeId, mode) => {
    const palette = getCategoricalColors(themeId, mode);
    expect(palette).toHaveLength(SERIES_COUNT);
    for (const colour of palette) {
      expect(colour).toMatch(COLOUR);
    }
  });

  it.each(THEME_MODES)(
    '%s %s keeps every series 3:1 against surface and background',
    (themeId, mode) => {
      const theme = ThemeSchemes[themeId][mode];
      for (const colour of getCategoricalColors(themeId, mode)) {
        const luminance = getLuminance(colour);
        for (const surface of [theme.surface, theme.background]) {
          expect(getContrastRatio(luminance, getLuminance(surface))).toBeGreaterThanOrEqual(
            MIN_GRAPHIC_CONTRAST,
          );
        }
      }
    },
  );

  it.each(THEME_MODES)('%s %s keeps all eight series visually distinct', (themeId, mode) => {
    expect(minPairwiseDeltaE(getCategoricalColors(themeId, mode))).toBeGreaterThanOrEqual(
      MIN_PAIRWISE_DELTA_E,
    );
  });

  it.each(THEME_MODES)(
    '%s %s does not reuse an exact income, expense, error, success or warning colour',
    (themeId, mode) => {
      const theme = ThemeSchemes[themeId][mode];
      const status = [theme.income, theme.expense, theme.error, theme.success, theme.warning];
      for (const colour of getCategoricalColors(themeId, mode)) {
        expect(status).not.toContain(colour);
      }
    },
  );

  it.each(THEME_MODES)(
    '%s %s keeps the first four series clear of the status hues',
    (themeId, mode) => {
      const theme = ThemeSchemes[themeId][mode];
      const status = [theme.income, theme.expense, theme.error, theme.success, theme.warning];
      const first = getCategoricalColors(themeId, mode).slice(0, FIRST_SLOTS);
      for (const colour of first) {
        const nearest = Math.min(...status.map(statusColour => deltaE76(colour, statusColour)));
        expect(nearest).toBeGreaterThanOrEqual(MIN_FIRST_SLOT_SEMANTIC_DELTA_E);
      }
    },
  );

  it.each(THEME_IDS)('%s returns the same array identity on every lookup', themeId => {
    for (const mode of MODES) {
      expect(getCategoricalColors(themeId, mode)).toBe(getCategoricalColors(themeId, mode));
    }
  });

  it('measures near-duplicates below the distinctness threshold', () => {
    expect(deltaE76('#2F60B2', '#2F60B3')).toBeLessThan(MIN_PAIRWISE_DELTA_E);
    expect(deltaE76('#2F60B2', '#BC4C31')).toBeGreaterThan(MIN_PAIRWISE_DELTA_E);
  });
});
