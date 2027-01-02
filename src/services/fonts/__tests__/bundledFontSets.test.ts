import { FontIds } from '@/src/constants/design-tokens';

describe('bundled font sets', () => {
  it('marks native font sets loaded before the first layout', () => {
    jest.isolateModules(() => {
      jest.doMock('@/src/services/fonts/fontAssets', () => ({
        bundledFontSetsAvailable: true,
        loadFontAssets: jest.fn(),
      }));

      const { isFontSetLoaded } =
        require('@/src/services/fonts/loadFontSet') as typeof import('@/src/services/fonts/loadFontSet');

      expect(isFontSetLoaded(FontIds.DEEP_SPACE)).toBe(true);
      expect(isFontSetLoaded(FontIds.IVY)).toBe(true);
      expect(isFontSetLoaded(FontIds.EDITORIAL)).toBe(true);
    });
  });

  it('leaves web font sets unloaded until the runtime fetch finishes', () => {
    jest.isolateModules(() => {
      jest.doMock('@/src/services/fonts/fontAssets', () => ({
        bundledFontSetsAvailable: false,
        loadFontAssets: jest.fn(),
      }));

      const { isFontSetLoaded } =
        require('@/src/services/fonts/loadFontSet') as typeof import('@/src/services/fonts/loadFontSet');

      expect(isFontSetLoaded(FontIds.DEEP_SPACE)).toBe(false);
    });
  });
});
