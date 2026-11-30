import { Shape, Spacing, ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { ResolvedThemeProvider } from '@/src/contexts/ThemeContext';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { useTheme } from '@/src/hooks/use-theme';
import { useThemePrefs } from '@/src/hooks/useThemePrefs';
import { render, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

jest.mock('@/src/contexts/app-shell/appReady', () => ({
  useAppReady: () => ({
    loadedFontId: 'deep-space',
    fontsReady: true,
  }),
}));

const mockUseThemePrefs = jest.fn(() => ({
  themeMode: 'light' as const,
  themeId: 'deep-space' as const,
  fontId: 'deep-space' as const,
  themePreference: 'light' as const,
  setThemePreference: jest.fn(),
  setThemeId: jest.fn(),
  setFontId: jest.fn(),
}));

jest.mock('@/src/hooks/useThemePrefs', () => ({
  useThemePrefs: () => mockUseThemePrefs(),
}));
jest.mock('@/src/services/fonts/loadFontSet', () => ({
  isFontSetLoaded: (fontId: string) => fontId === 'deep-space',
}));

describe('useTheme', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('demos a setup theme without writing persisted prefs', () => {
    const persisted = renderHook(() => useTheme());
    const previewed = renderHook(() => useTheme(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ThemeOverride themeId={ThemeIds.IVY}>{children}</ThemeOverride>
      ),
    });

    expect(persisted.result.current.themeId).toBe(ThemeIds.DEEP_SPACE);
    expect(previewed.result.current.themeId).toBe(ThemeIds.IVY);
    expect(previewed.result.current.theme.primary).not.toBe(persisted.result.current.theme.primary);
  });

  it('returns a stable memoized reference across re-renders', () => {
    const fallback = renderHook(() => useTheme());
    const firstFallback = fallback.result.current;
    fallback.rerender({});
    expect(fallback.result.current).toBe(firstFallback);
    expect(fallback.result.current.tokens).toBe(firstFallback.tokens);
    expect(fallback.result.current.blend).toBe(firstFallback.blend);

    const provided = renderHook(() => useTheme(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ResolvedThemeProvider>{children}</ResolvedThemeProvider>
      ),
    });
    const firstProvided = provided.result.current;
    provided.rerender({});
    expect(provided.result.current).toBe(firstProvided);
    expect(provided.result.current.tokens).toBe(firstProvided.tokens);
    expect(provided.result.current.shape).toBe(firstProvided.shape);
    expect(provided.result.current.spacing).toBe(firstProvided.spacing);
    expect(provided.result.current.elevation).toBe(firstProvided.elevation);
    expect(provided.result.current.getElevationStyle).toBe(firstProvided.getElevationStyle);
    expect(provided.result.current.blend).toBe(firstProvided.blend);
  });

  it('exposes resolved shape, spacing density, and elevation helper', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.shape.radius).toEqual(Shape.radius);
    expect(result.current.spacing).toEqual(Spacing);
    expect(result.current.spacingDensity).toBe(1);
    expect(result.current.getElevationStyle('md')).toEqual(
      expect.objectContaining({
        elevation: result.current.elevation.md.elevation,
        shadowColor: result.current.theme.shadow,
        boxShadow: expect.any(String),
        shadowOffset: { width: 0, height: result.current.elevation.md.offsetY },
        shadowOpacity: result.current.elevation.md.opacity,
        shadowRadius: result.current.elevation.md.radius,
      }),
    );
  });

  it('resolves theme prefs once inside ResolvedThemeProvider across many consumers', () => {
    function Consumer({ label }: { label: string }) {
      const { themeId } = useTheme();
      return <Text>{`${label}:${themeId}`}</Text>;
    }

    render(
      <ResolvedThemeProvider>
        <Consumer label="a" />
        <Consumer label="b" />
        <Consumer label="c" />
      </ResolvedThemeProvider>,
    );

    expect(mockUseThemePrefs).toHaveBeenCalledTimes(1);
    expect(useThemePrefs()).toBeDefined();
  });

  it('does not poison _contrastCache across themes with different contrast ink tokens', () => {
    const sharedColor = '#1E3A8A';

    const deepSpace = renderHook(() => useTheme(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ThemeOverride themeId={ThemeIds.DEEP_SPACE} mode="light">
          {children}
        </ThemeOverride>
      ),
    });
    const goldObsidian = renderHook(() => useTheme(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ThemeOverride themeId={ThemeIds.GOLD_OBSIDIAN} mode="light">
          {children}
        </ThemeOverride>
      ),
    });

    const deepSpaceInk = deepSpace.result.current.onContrast(sharedColor);
    const goldObsidianInk = goldObsidian.result.current.onContrast(sharedColor);

    expect(deepSpaceInk).toBe(ThemeSchemes[ThemeIds.DEEP_SPACE].light.onHighContrastSurface);
    expect(goldObsidianInk).toBe(ThemeSchemes[ThemeIds.GOLD_OBSIDIAN].light.onHighContrastSurface);
    expect(goldObsidianInk).not.toBe(deepSpaceInk);
  });
});
