import {
  getThemeColors,
  ThemeIds,
  type ThemeId,
  type ThemeMode,
} from '@/src/constants/design-tokens';
import {
  getContrastRatio,
  getLuminance,
  getWCAGContrastColor,
} from '@/src/design-system/colorMath';
import { getVariantColors, type ComponentVariant } from '@/src/design-system/variants';

const ratio = (fg: string, bg: string) => getContrastRatio(getLuminance(fg), getLuminance(bg));

const SEMANTIC_VARIANTS: readonly ComponentVariant[] = [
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
];

const THEME_IDS = Object.values(ThemeIds) as ThemeId[];
const MODES: readonly ThemeMode[] = ['light', 'dark'];

describe('getVariantColors', () => {
  it('uses Gold Obsidian emerald income token instead of gold success', () => {
    for (const mode of MODES) {
      const theme = getThemeColors(ThemeIds.GOLD_OBSIDIAN, mode);
      const onContrast = (bg: string) =>
        getWCAGContrastColor(bg, theme.onHighContrastSurface, theme.onLowContrastSurface);

      const income = getVariantColors(theme, onContrast, 'income');
      const success = getVariantColors(theme, onContrast, 'success');

      expect(income.main).toBe(theme.income);
      expect(income.main).not.toBe(theme.success);
      expect(success.main).toBe(theme.success);
      expect(ratio(income.onLight, income.light)).toBeGreaterThanOrEqual(4.5);
      expect(income.contrast).toBe(onContrast(income.main));
    }
  });

  it('maps liability, equity, expense, and transfer to their own semantic tokens', () => {
    const theme = getThemeColors(ThemeIds.DEEP_SPACE, 'dark');
    const onContrast = (bg: string) =>
      getWCAGContrastColor(bg, theme.onHighContrastSurface, theme.onLowContrastSurface);

    expect(getVariantColors(theme, onContrast, 'liability').main).toBe(theme.liability);
    expect(getVariantColors(theme, onContrast, 'equity').main).toBe(theme.equity);
    expect(getVariantColors(theme, onContrast, 'expense').main).toBe(theme.expense);
    expect(getVariantColors(theme, onContrast, 'transfer').main).toBe(theme.transfer);
  });

  it.each(THEME_IDS.flatMap(themeId => MODES.map(mode => [themeId, mode] as const)))(
    '%s %s satisfies >= 4.5:1 onLight contrast and resolves contrast ink for all semantic variants',
    (themeId, mode) => {
      const theme = getThemeColors(themeId, mode);
      const onContrast = (bg: string) =>
        getWCAGContrastColor(bg, theme.onHighContrastSurface, theme.onLowContrastSurface);

      for (const variant of SEMANTIC_VARIANTS) {
        const colors = getVariantColors(theme, onContrast, variant);
        expect(ratio(colors.onLight, colors.light)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(colors.contrast, colors.main)).toBeGreaterThanOrEqual(4.3);
      }
    },
  );
});
