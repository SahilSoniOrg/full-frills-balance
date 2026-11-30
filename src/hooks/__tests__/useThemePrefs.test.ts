import { FontIds, ThemeIds, type ThemeId } from '@/src/constants/design-tokens';
import { useThemePrefs } from '@/src/hooks/useThemePrefs';
import { usePreference } from '@/src/hooks/usePreference';
import { commitFontIdAfterLoad } from '@/src/services/fonts/loadFontSet';
import { act, renderHook } from '@testing-library/react-native';

jest.mock('@/src/hooks/usePreference', () => ({ usePreference: jest.fn() }));
jest.mock('@/src/services/fonts/loadFontSet', () => ({ commitFontIdAfterLoad: jest.fn() }));

const storedWrites = {
  themeId: jest.fn(),
  fontId: jest.fn(),
};

describe('useThemePrefs theme and font', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (usePreference as jest.Mock).mockImplementation((key: 'themeId' | 'fontId') => ({
      value: undefined,
      setValue: storedWrites[key] ?? jest.fn(),
    }));
    (commitFontIdAfterLoad as jest.Mock).mockImplementation(
      async (fontId: string, commit: (id: string) => void) => commit(fontId),
    );
  });

  it.each([
    [ThemeIds.DEEP_SPACE, FontIds.DEEP_SPACE],
    [ThemeIds.IVY, FontIds.IVY],
    [ThemeIds.EDITORIAL, FontIds.EDITORIAL],
    [ThemeIds.GOLD_OBSIDIAN, FontIds.DEEP_SPACE],
  ])('picking %s also selects its font %s', (themeId: ThemeId, fontId: string) => {
    const { result } = renderHook(() => useThemePrefs());

    act(() => result.current.setThemeId(themeId));

    expect(storedWrites.themeId).toHaveBeenCalledWith(themeId);
    expect(commitFontIdAfterLoad).toHaveBeenCalledWith(fontId, expect.any(Function));
    expect(storedWrites.fontId).toHaveBeenCalledWith(fontId);
  });

  it('keeps the font selectable after a theme is picked', () => {
    const { result } = renderHook(() => useThemePrefs());

    act(() => result.current.setThemeId(ThemeIds.IVY));
    act(() => result.current.setFontId(FontIds.EDITORIAL));

    expect(storedWrites.fontId).toHaveBeenLastCalledWith(FontIds.EDITORIAL);
  });
});
