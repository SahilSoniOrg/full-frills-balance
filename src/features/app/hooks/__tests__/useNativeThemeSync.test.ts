import {
  useAppearanceSchemeSync,
  useNotificationAccentSync,
  useSystemBackgroundSync,
  useWebThemeSync,
} from '@/src/features/app/hooks/useNativeThemeSync';
import { notificationService } from '@/src/services/notification/NotificationService';
import { renderHook } from '@testing-library/react-native';
import * as SystemUI from 'expo-system-ui';
import { Appearance, Platform } from 'react-native';

jest.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock('@/src/services/notification/NotificationService', () => ({
  notificationService: {
    setAccentColor: jest.fn(),
  },
}));

describe('useNativeThemeSync', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
    jest.restoreAllMocks();
  });

  describe('useAppearanceSchemeSync', () => {
    it('syncs light, dark, and system (auto) onto Appearance.setColorScheme on native', () => {
      const spy = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);

      const { rerender } = renderHook(
        ({ pref }: { pref: 'system' | 'light' | 'dark' }) => useAppearanceSchemeSync(pref),
        { initialProps: { pref: 'light' as 'system' | 'light' | 'dark' } },
      );
      expect(spy).toHaveBeenLastCalledWith('light');

      rerender({ pref: 'dark' });
      expect(spy).toHaveBeenLastCalledWith('dark');

      rerender({ pref: 'system' });
      expect(spy).toHaveBeenLastCalledWith('auto');
    });

    it('is a no-op on web', () => {
      Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
      const spy = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);

      renderHook(() => useAppearanceSchemeSync('dark'));
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe('useSystemBackgroundSync', () => {
    it('sets the native root background color', () => {
      renderHook(() => useSystemBackgroundSync('#F5F5FA'));
      expect(SystemUI.setBackgroundColorAsync).toHaveBeenCalledWith('#F5F5FA');
    });
  });

  describe('useNotificationAccentSync', () => {
    it('forwards primary color to notificationService', () => {
      renderHook(() => useNotificationAccentSync('#5C3DF5'));
      expect(notificationService.setAccentColor).toHaveBeenCalledWith('#5C3DF5');
    });
  });

  describe('useWebThemeSync', () => {
    const originalDocument = globalThis.document;

    afterEach(() => {
      Object.defineProperty(globalThis, 'document', {
        value: originalDocument,
        configurable: true,
      });
    });

    it('does nothing on native platforms', () => {
      const setAttribute = jest.fn();
      Object.defineProperty(globalThis, 'document', {
        value: {
          documentElement: { style: {} },
          head: { appendChild: jest.fn() },
          querySelector: jest.fn(() => ({ setAttribute, hasAttribute: () => false })),
        },
        configurable: true,
      });

      renderHook(() => useWebThemeSync('#0A0A0C', 'dark'));
      expect(setAttribute).not.toHaveBeenCalled();
    });

    it('syncs html color-scheme, backgroundColor, and meta tags on web', () => {
      Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });

      const metaStore = new Map<
        string,
        {
          attrs: Map<string, string>;
          setAttribute: (k: string, v: string) => void;
          hasAttribute: (k: string) => boolean;
          removeAttribute: (k: string) => void;
        }
      >();
      const makeMeta = (initialName = '', initialAttrs: Record<string, string> = {}) => {
        const attrs = new Map<string, string>(Object.entries(initialAttrs));
        if (initialName) attrs.set('name', initialName);
        return {
          attrs,
          setAttribute: (k: string, v: string) => attrs.set(k, v),
          hasAttribute: (k: string) => attrs.has(k),
          removeAttribute: (k: string) => attrs.delete(k),
        };
      };
      // Pre-populate a media-scoped theme-color meta tag to verify media removal
      metaStore.set(
        'theme-color',
        makeMeta('theme-color', { content: '#000000', media: '(prefers-color-scheme: dark)' }),
      );

      const docStyle: Record<string, string> = {};
      Object.defineProperty(globalThis, 'document', {
        value: {
          documentElement: { style: docStyle },
          head: {
            appendChild: (node: ReturnType<typeof makeMeta>) => {
              const name = node.attrs.get('name');
              if (name) metaStore.set(name, node);
            },
          },
          querySelector: (selector: string) => {
            const match = selector.match(/meta\[name="([^"]+)"\]/);
            return match ? (metaStore.get(match[1]) ?? null) : null;
          },
          createElement: () => makeMeta(),
        },
        configurable: true,
      });

      const { rerender } = renderHook(
        ({ bg, mode }: { bg: string; mode: 'light' | 'dark' }) => useWebThemeSync(bg, mode),
        { initialProps: { bg: '#F5F5FA', mode: 'light' as 'light' | 'dark' } },
      );

      expect(docStyle.colorScheme).toBe('light');
      expect(docStyle.backgroundColor).toBe('#F5F5FA');
      expect(metaStore.get('theme-color')?.attrs.get('content')).toBe('#F5F5FA');
      expect(metaStore.get('theme-color')?.attrs.has('media')).toBe(false);
      expect(metaStore.get('color-scheme')?.attrs.get('content')).toBe('light');
      expect(metaStore.get('apple-mobile-web-app-status-bar-style')?.attrs.get('content')).toBe(
        'default',
      );

      rerender({ bg: '#0A0A0C', mode: 'dark' });
      expect(docStyle.colorScheme).toBe('dark');
      expect(docStyle.backgroundColor).toBe('#0A0A0C');
      expect(metaStore.get('theme-color')?.attrs.get('content')).toBe('#0A0A0C');
      expect(metaStore.get('color-scheme')?.attrs.get('content')).toBe('dark');
      expect(metaStore.get('apple-mobile-web-app-status-bar-style')?.attrs.get('content')).toBe(
        'black-translucent',
      );
    });
  });
});
