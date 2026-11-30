import { Theme } from '@/src/constants/design-tokens';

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
    case 'equity':
    case 'income':
      return {
        main: theme.success,
        light: theme.successLight,
        contrast: resolveContrast(theme.success),
        onLight: theme.onSuccessLight,
      };
    case 'warning':
    case 'liability':
      return {
        main: theme.warning,
        light: theme.warningLight,
        contrast: resolveContrast(theme.warning),
        onLight: theme.onWarningLight,
      };
    case 'error':
    case 'expense':
      return {
        main: theme.error,
        light: theme.errorLight,
        contrast: resolveContrast(theme.error),
        onLight: theme.onErrorLight,
      };
    case 'asset':
      return {
        main: theme.asset,
        light: theme.assetLight,
        contrast: resolveContrast(theme.asset),
        onLight: theme.onAssetLight,
      };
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
