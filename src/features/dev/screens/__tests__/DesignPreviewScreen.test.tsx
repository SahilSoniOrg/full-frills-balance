import { AppConfig } from '@/src/constants/app-config';
import {
  FontIds,
  getThemeCatalog,
  getThemeDefaultFontId,
  ThemeIds,
  ThemeSchemes,
} from '@/src/constants/design-tokens';
import DesignPreviewScreen from '@/src/features/dev/screens/DesignPreviewScreen';
import { ensureAllFontSetsLoaded } from '@/src/services/fonts/loadFontSet';
import { fireEvent, render, screen, waitFor } from '@/src/testing/render';

jest.mock('@/src/hooks/useThemePrefs', () => ({
  useThemePrefs: () => ({
    themePreference: 'light',
    themeMode: 'light',
    themeId: 'deep-space',
    fontId: 'deep-space',
    setThemePreference: jest.fn(),
    setThemeId: jest.fn(),
    setFontId: jest.fn(),
  }),
}));

jest.mock('@/src/services/fonts/loadFontSet', () => ({
  ensureAllFontSetsLoaded: jest.fn(() => Promise.resolve()),
  isFontSetLoaded: jest.fn(() => true),
}));

jest.mock('expo-router', () => ({
  Redirect: () => null,
}));

describe('DesignPreviewScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists every catalog theme and switches ThemeOverride + resolved shape info on select', async () => {
    render(<DesignPreviewScreen />);

    await waitFor(() => {
      expect(ensureAllFontSetsLoaded).toHaveBeenCalled();
    });

    for (const entry of getThemeCatalog()) {
      expect(screen.getByTestId(`design-preview-theme-item-${entry.id}`)).toBeTruthy();
      expect(
        screen.getByText(AppConfig.strings.settings.appearance.themes[entry.id].label),
      ).toBeTruthy();
    }

    expect(screen.getByText('Radius scale (density 1x)')).toBeTruthy();
    expect(screen.getByText('shadow md (el 3, blur 4px)')).toBeTruthy();

    fireEvent.press(screen.getByTestId(`design-preview-theme-item-${ThemeIds.IVY}`));

    expect(
      screen.getByTestId(`design-preview-theme-item-${ThemeIds.IVY}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(getThemeDefaultFontId(ThemeIds.IVY)).toBe(FontIds.IVY);
    expect(screen.getByText('Primary Text')).toHaveStyle({
      color: ThemeSchemes[ThemeIds.IVY].light.primary,
    });
  });
});
