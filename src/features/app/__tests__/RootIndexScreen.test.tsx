import { renderWithEvidence as render } from '@/src/testing/behavior/renderWithEvidence';
import { act, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';
import { RootIndexScreen } from '../RootIndexScreen';
import { resetInitialUrlCacheForTests } from '../initialUrl';
import { isRootIndexPending } from '../splashHandoff';

let mockIsFocused = true;
let mockLaunch: { kind: string; workplaceId?: string } = { kind: 'setup' };
let mockIsAppReady = true;

jest.mock('expo-router', () => ({
  Redirect: ({ href }: { href: string }) => {
    const ReactLocal = jest.requireActual<typeof import('react')>('react');
    const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
    return ReactLocal.createElement(Text, { testID: 'mock-redirect' }, href);
  },
  useIsFocused: () => mockIsFocused,
}));

jest.mock('expo-linking', () => ({
  getInitialURL: jest.fn(),
  parse: jest.fn((url: string) => {
    const parsed = new URL(url.replace(/^fullfrillsbalance:\/\//, 'https://app.local/'));
    return {
      path: parsed.pathname.replace(/^\/+/, ''),
      queryParams: Object.fromEntries(parsed.searchParams.entries()),
    };
  }),
}));

jest.mock('@/src/contexts/app-shell/AppReadyProvider', () => ({
  useAppReady: () => ({ isAppReady: mockIsAppReady }),
}));

jest.mock('@/src/hooks/use-theme', () => ({
  useTheme: () => ({ theme: { background: '#000000' } }),
}));

jest.mock('../LaunchCoordinator', () => ({
  useLaunchCoordinator: () => mockLaunch,
}));

describe('RootIndexScreen splash hold', () => {
  beforeEach(() => {
    mockIsFocused = true;
    mockIsAppReady = true;
    mockLaunch = { kind: 'setup' };
    resetInitialUrlCacheForTests();
    jest.mocked(Linking.getInitialURL).mockReset().mockResolvedValue(null);
  });

  it('does not hold the native splash screen during fresh-install setup or picker gates', async () => {
    mockLaunch = { kind: 'setup' };
    const setupRender = render(<RootIndexScreen />);
    expect(isRootIndexPending()).toBe(false);
    setupRender.unmount();

    mockLaunch = { kind: 'picker' };
    const pickerRender = render(<RootIndexScreen />);
    expect(isRootIndexPending()).toBe(false);
    pickerRender.unmount();
  });

  it('holds splash while an open launch resolves and releases immediately on blur even if still mounted', async () => {
    let resolveUrl!: (value: string | null) => void;
    jest.mocked(Linking.getInitialURL).mockReturnValueOnce(
      new Promise(resolve => {
        resolveUrl = resolve;
      }),
    );
    mockLaunch = { kind: 'open', workplaceId: 'wp-1' };

    const view = render(<RootIndexScreen />);
    expect(isRootIndexPending()).toBe(true);

    await act(async () => {
      resolveUrl(null);
    });
    await waitFor(() => expect(view.getByTestId('mock-redirect').props.children).toBe('/(tabs)'));
    // Still focused in this render, so hold remains until focus leaves or unmount.
    expect(isRootIndexPending()).toBe(true);

    mockIsFocused = false;
    view.rerender(<RootIndexScreen />);
    expect(isRootIndexPending()).toBe(false);
  });

  it('does not hold splash for a mismatched deep link subpath', async () => {
    jest
      .mocked(Linking.getInitialURL)
      .mockResolvedValueOnce('fullfrillsbalance://journal-entry?workplaceId=other-wp');
    mockLaunch = { kind: 'open', workplaceId: 'wp-1' };

    render(<RootIndexScreen />);
    await waitFor(() => expect(isRootIndexPending()).toBe(false));
  });

  it('bounds a stalled initial URL promise so an open launch still redirects', async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(Linking.getInitialURL).mockReturnValueOnce(new Promise(() => {}));
      mockLaunch = { kind: 'open', workplaceId: 'wp-1' };

      const view = render(<RootIndexScreen />);
      expect(isRootIndexPending()).toBe(true);

      await act(async () => {
        jest.advanceTimersByTime(150);
      });

      expect(view.getByTestId('mock-redirect').props.children).toBe('/(tabs)');
    } finally {
      jest.useRealTimers();
    }
  });
});
