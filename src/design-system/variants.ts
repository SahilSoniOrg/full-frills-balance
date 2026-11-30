import { Opacity, Theme } from '@/src/constants/design-tokens';
import { blendColors, getReadableColor } from '@/src/design-system/colorMath';

export type ComponentVariant =
  | 'default'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'success'
  | 'warning'
  | 'error'
  | 'asset'
  | 'liability'
  | 'equity'
  | 'income'
  | 'expense'
  | 'transfer'
  | 'text';

export interface VariantColors {
  /** Accent colour for text, icons and outlines. */
  main: string;
  /** Tint fill behind the variant. */
  light: string;
  /** Ink on a solid `main` fill. */
  contrast: string;
  /** Ink on the `light` tint. Readable at >= 4.5:1 in every theme. */
  onLight: string;
}

const ON_LIGHT_MIN_RATIO = 4.5;

/**
 * Centralized mapping of component variants to theme colors.
 * Used to ensure consistency across AppText, Badge, AppButton, etc.
 */
export const getVariantColors = (
  theme: Theme,
  onContrast: (bg: string) => string,
  variant: ComponentVariant,
): VariantColors => {
  // Helper to resolve contrast tokens
  const resolveContrast = (bg: string) => onContrast(bg);
  const resolveSemantic = (
    main: string,
    fallbackMain: string,
    fallbackLight: string,
    fallbackOnLight: string,
  ): VariantColors => {
    if (main === fallbackMain) {
      return {
        main,
        light: fallbackLight,
        contrast: resolveContrast(main),
        onLight: fallbackOnLight,
      };
    }
    const light = theme.surface
      ? blendColors(main, theme.surface, Opacity.soft)
      : (fallbackLight ?? theme.surfaceSecondary);
    return {
      main,
      light,
      contrast: resolveContrast(main),
      onLight: light ? getReadableColor(main, light, ON_LIGHT_MIN_RATIO) : main,
    };
  };

  switch (variant) {
    case 'primary':
      return {
        main: theme.primary,
        light: theme.primaryLight,
        contrast: theme.onPrimary,
        onLight: theme.onPrimaryLight,
      };
    case 'secondary':
      return {
        main: theme.textSecondary,
        light: theme.surfaceSecondary,
        contrast: theme.text,
        onLight: theme.textSecondary,
      };
    case 'tertiary':
      return {
        main: theme.textTertiary,
        light: theme.surfaceSecondary,
        contrast: theme.text,
        onLight: theme.textTertiary,
      };
    case 'success':
      return {
        main: theme.success,
        light: theme.successLight,
        contrast: resolveContrast(theme.success),
        onLight: theme.onSuccessLight,
      };
    case 'equity':
      return resolveSemantic(theme.equity, theme.success, theme.successLight, theme.onSuccessLight);
    case 'income':
      return resolveSemantic(theme.income, theme.success, theme.successLight, theme.onSuccessLight);
    case 'warning':
      return {
        main: theme.warning,
        light: theme.warningLight,
        contrast: resolveContrast(theme.warning),
        onLight: theme.onWarningLight,
      };
    case 'liability':
      return resolveSemantic(
        theme.liability,
        theme.warning,
        theme.warningLight,
        theme.onWarningLight,
      );
    case 'error':
      return {
        main: theme.error,
        light: theme.errorLight,
        contrast: resolveContrast(theme.error),
        onLight: theme.onErrorLight,
      };
    case 'expense':
      return resolveSemantic(theme.expense, theme.error, theme.errorLight, theme.onErrorLight);
    case 'asset':
      return {
        main: theme.asset,
        light: theme.assetLight,
        contrast: resolveContrast(theme.asset),
        onLight: theme.onAssetLight,
      };
    case 'transfer':
      return resolveSemantic(
        theme.transfer,
        theme.primary,
        theme.primaryLight,
        theme.onPrimaryLight,
      );
    case 'text':
    case 'default':
    default:
      return {
        main: theme.text,
        light: theme.surfaceSecondary,
        contrast: theme.textSecondary,
        onLight: theme.text,
      };
  }
};
