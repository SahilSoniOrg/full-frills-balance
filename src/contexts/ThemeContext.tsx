import {
  type CategoricalColors,
  type ColorKey,
  type ContextualTokens,
  type ElevationKey,
  type ElevationMetric,
  type ElevationStyle,
  type FontId,
  type FontTheme,
  getCategoricalColors,
  getContextualTokens,
  getElevationStyle,
  getFontTheme,
  getThemeColors,
  getThemeDesign,
  type RadiusScale,
  type SpacingScale,
  type Theme,
  type ThemeId,
  type ThemeMode,
} from '@/src/constants/design-tokens';
import { useAppReady } from '@/src/contexts/app-shell/appReady';
import { blendColors, getWCAGContrastColor } from '@/src/design-system/colorMath';
import {
  type ComponentVariant,
  getVariantColors,
  type VariantColors,
} from '@/src/design-system/variants';
import { useThemePrefs } from '@/src/hooks/useThemePrefs';
import { isFontSetLoaded } from '@/src/services/fonts/loadFontSet';
import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { Platform } from 'react-native';

export type ThemeOverrideValue = {
  mode?: ThemeMode;
  themeId?: ThemeId;
  fontId?: FontId;
};

export type ResolvedThemeValue = {
  theme: Theme;
  /** Eight categorical series colours for this theme and mode, in series order. */
  categorical: CategoricalColors;
  themeMode: ThemeMode;
  themeId: ThemeId;
  fonts: FontTheme;
  tokens: ContextualTokens;
  shape: { radius: RadiusScale };
  spacing: SpacingScale;
  spacingDensity: number;
  elevation: Record<ElevationKey, ElevationMetric>;
  getElevationStyle: (level: ElevationKey) => ElevationStyle;
  onContrast: (colorOrToken: string | ColorKey) => string;
  blend: (color: string, alpha: number) => string;
  getVariantColors: (variant: ComponentVariant) => VariantColors;
};

const _contrastCache = new Map<string, string>();
const SYSTEM_FONT_FAMILY =
  Platform.select({ ios: 'System', android: 'sans-serif', default: 'system-ui' }) ?? 'system-ui';
const SYSTEM_FONTS: FontTheme = {
  regular: SYSTEM_FONT_FAMILY,
  medium: SYSTEM_FONT_FAMILY,
  semibold: SYSTEM_FONT_FAMILY,
  bold: SYSTEM_FONT_FAMILY,
  heading: SYSTEM_FONT_FAMILY,
  subheading: SYSTEM_FONT_FAMILY,
};

const ThemeOverrideContext = createContext<ThemeOverrideValue | null>(null);
export const ResolvedThemeContext = createContext<ResolvedThemeValue | null>(null);

export function useThemeOverride() {
  return useContext(ThemeOverrideContext);
}

export function useResolveThemeValue(): ResolvedThemeValue {
  const { themeMode: uiThemeMode, themeId, fontId } = useThemePrefs();
  const { loadedFontId } = useAppReady();
  const themeOverride = useThemeOverride();
  const themeMode = themeOverride?.mode ?? uiThemeMode;
  const resolvedThemeId = themeOverride?.themeId ?? themeId;
  const requestedFontId = themeOverride?.fontId ?? fontId;
  const resolvedFontId = isFontSetLoaded(requestedFontId)
    ? requestedFontId
    : loadedFontId && isFontSetLoaded(loadedFontId)
      ? loadedFontId
      : null;

  const theme = getThemeColors(resolvedThemeId, themeMode);
  const design = getThemeDesign(resolvedThemeId);
  const categorical = getCategoricalColors(resolvedThemeId, themeMode);
  const fonts = resolvedFontId ? getFontTheme(resolvedFontId) : SYSTEM_FONTS;
  const tokens = useMemo(() => getContextualTokens(theme), [theme]);
  const shape = useMemo(() => ({ radius: design.radius }), [design.radius]);
  const resolveElevationStyle = useCallback(
    (level: ElevationKey) => getElevationStyle(theme, level, design.elevation),
    [theme, design.elevation],
  );

  const onContrastRaw = useMemo(() => {
    return (color: string) => {
      if (!color) return theme.text;
      const cacheKey = `${color}|${theme.onHighContrastSurface}|${theme.onLowContrastSurface}`;
      const cached = _contrastCache.get(cacheKey);
      if (cached !== undefined) return cached;

      const result = getWCAGContrastColor(
        color,
        theme.onHighContrastSurface,
        theme.onLowContrastSurface,
      );
      _contrastCache.set(cacheKey, result);
      return result;
    };
  }, [theme.onHighContrastSurface, theme.onLowContrastSurface, theme.text]);

  const onContrastToken = useCallback(
    (key: ColorKey) => {
      return onContrastRaw(theme[key] as string);
    },
    [theme, onContrastRaw],
  );

  const onContrast = useCallback(
    (colorOrToken: string | ColorKey) => {
      if (Object.prototype.hasOwnProperty.call(theme, colorOrToken)) {
        return onContrastToken(colorOrToken as ColorKey);
      }
      return onContrastRaw(colorOrToken as string);
    },
    [theme, onContrastToken, onContrastRaw],
  );

  const blend = useCallback(
    (color: string, alpha: number) => blendColors(color, theme.surface, alpha),
    [theme.surface],
  );

  const resolveVariantColors = useCallback(
    (variant: ComponentVariant) => {
      return getVariantColors(theme, onContrastRaw, variant);
    },
    [theme, onContrastRaw],
  );

  return useMemo<ResolvedThemeValue>(
    () => ({
      theme,
      categorical,
      themeMode,
      themeId: resolvedThemeId,
      fonts,
      tokens,
      shape,
      spacing: design.spacing,
      spacingDensity: design.spacingDensity,
      elevation: design.elevation,
      getElevationStyle: resolveElevationStyle,
      onContrast,
      blend,
      getVariantColors: resolveVariantColors,
    }),
    [
      theme,
      categorical,
      themeMode,
      resolvedThemeId,
      fonts,
      tokens,
      shape,
      design.spacing,
      design.spacingDensity,
      design.elevation,
      resolveElevationStyle,
      onContrast,
      blend,
      resolveVariantColors,
    ],
  );
}

export function ResolvedThemeProvider({ children }: { children: React.ReactNode }) {
  const value = useResolveThemeValue();
  return <ResolvedThemeContext.Provider value={value}>{children}</ResolvedThemeContext.Provider>;
}

export function ThemeOverride({
  mode,
  themeId,
  fontId,
  children,
}: ThemeOverrideValue & { children: React.ReactNode }) {
  const parentOverride = useThemeOverride();
  const value = useMemo<ThemeOverrideValue>(
    () => ({
      mode: mode ?? parentOverride?.mode,
      themeId: themeId ?? parentOverride?.themeId,
      fontId: fontId ?? parentOverride?.fontId,
    }),
    [mode, themeId, fontId, parentOverride?.mode, parentOverride?.themeId, parentOverride?.fontId],
  );
  return (
    <ThemeOverrideContext.Provider value={value}>
      <ResolvedThemeProvider>{children}</ResolvedThemeProvider>
    </ThemeOverrideContext.Provider>
  );
}
