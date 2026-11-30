import { ThemeIds, ThemeSchemes } from '@/src/constants/design-tokens';
import { buildNavigationTheme } from '@/src/features/app/navigationTheme';
import { DarkTheme, DefaultTheme } from 'expo-router';

// Stock navigation themes are only read for their fonts, so stub them with distinct values.
jest.mock('expo-router', () => ({
  DefaultTheme: { dark: false, colors: {}, fonts: { regular: { fontFamily: 'light-stock' } } },
  DarkTheme: { dark: true, colors: {}, fonts: { regular: { fontFamily: 'dark-stock' } } },
}));

describe('buildNavigationTheme', () => {
  it('maps the app theme onto navigator colours, not the device scheme', () => {
    const theme = ThemeSchemes[ThemeIds.IVY].dark;
    const navigation = buildNavigationTheme(theme, true);

    expect(navigation.colors).toEqual({
      primary: theme.primary,
      background: theme.background,
      card: theme.surface,
      text: theme.text,
      border: theme.border,
      notification: theme.error,
    });
  });

  it('marks dark mode from the resolved app mode and keeps stock fonts', () => {
    const light = ThemeSchemes[ThemeIds.DEEP_SPACE].light;
    const dark = ThemeSchemes[ThemeIds.DEEP_SPACE].dark;

    expect(buildNavigationTheme(light, false)).toMatchObject({
      dark: false,
      fonts: DefaultTheme.fonts,
    });
    expect(buildNavigationTheme(dark, true)).toMatchObject({
      dark: true,
      fonts: DarkTheme.fonts,
    });
  });
});
