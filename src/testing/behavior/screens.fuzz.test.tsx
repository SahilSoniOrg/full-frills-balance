import { NOT_FOUND_STRINGS } from '@/src/constants/copy/domains/notFoundStrings';
import DesignPreviewScreen from '@/src/features/dev/screens/DesignPreviewScreen';
import { NotFoundScreen } from '@/src/features/app/NotFoundScreen';
import { JournalEntrySubmitBar } from '@/src/features/journal/entry/components/JournalEntrySubmitBar';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { fireEvent, render, waitFor } from '@/src/testing/render';
import { explore } from './explore';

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
  usePathname: () => '/missing',
  useGlobalSearchParams: () => ({}),
}));

jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { toDashboard: jest.fn() },
}));

jest.mock('@/src/components/layout/ScreenWithChrome', () => ({
  ScreenWithChrome: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/src/design-system/Keyboard', () => ({
  useKeyboard: () => ({ isKeyboardVisible: false }),
}));

function enabledControls(ui: ReturnType<typeof render>) {
  return (['button', 'switch', 'tab'] as const).flatMap(role =>
    ui.queryAllByRole(role).filter(node => node.props.accessibilityState?.disabled !== true),
  );
}

it('returns from the not-found screen once per enabled recovery press', async () => {
  const ui = render(<NotFoundScreen />);
  let recoveries = 0;
  await explore(
    pick => ({ taps: pick([1, 2, 3]) }),
    ({ taps }) => {
      const action = ui.getByLabelText(NOT_FOUND_STRINGS.action);
      for (let i = 0; i < taps; i++) {
        fireEvent.press(action);
        recoveries++;
      }
      expect(AppNavigation.toDashboard).toHaveBeenCalledTimes(recoveries);
      expect(ui.getByText(NOT_FOUND_STRINGS.title)).toBeTruthy();
    },
  );
}, 60000);

it('keeps the design preview usable while randomly pressing enabled controls', async () => {
  const ui = render(<DesignPreviewScreen />);
  await waitFor(() => {
    expect(ui.getByText('Design System Preview')).toBeTruthy();
  });
  await explore(
    pick => ({ index: pick([0, 1, 2, 3, 4, 5, 6, 7]) }),
    ({ index }) => {
      const controls = enabledControls(ui);
      expect(controls.length).toBeGreaterThan(8);
      fireEvent.press(controls[index % controls.length]);
      expect(ui.getByText('Design System Preview')).toBeTruthy();
      expect(ui.getByTestId('design-preview-theme')).toBeTruthy();
      expect(ui.getByRole('button', { name: 'Primary' })).toBeTruthy();
      expect(
        ui
          .getAllByRole('button', { name: 'Disabled' })
          .every(node => node.props.accessibilityState?.disabled === true),
      ).toBe(true);
    },
  );
}, 60000);

it('saves from the journal submit bar only while enabled and idle', async () => {
  const onPress = jest.fn();
  const onDisabledPress = jest.fn();
  const ui = render(<JournalEntrySubmitBar onPress={onPress} label="Save" disabled={false} />);
  let saves = 0;
  let blocked = 0;
  await explore(
    (pick, step) => ({
      flags: step < 4 ? step : pick([0, 1, 2, 3]),
      taps: pick([1, 2]),
    }),
    ({ flags, taps }) => {
      const disabled = Boolean(flags & 1);
      const loading = Boolean(flags & 2);
      ui.rerender(
        <JournalEntrySubmitBar
          onPress={onPress}
          onDisabledPress={onDisabledPress}
          label="Save"
          disabled={disabled}
          loading={loading}
          missingRequirementHint="Enter an amount greater than zero."
        />,
      );
      const save = ui.getByRole('button', {
        name: 'Save',
        disabled: disabled || loading,
        busy: loading,
      });
      for (let i = 0; i < taps; i++) {
        if (loading) {
          expect(save.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
          continue;
        }
        fireEvent.press(save);
        if (!disabled) saves++;
        else blocked++;
      }
      expect(onPress).toHaveBeenCalledTimes(saves);
      expect(onDisabledPress).toHaveBeenCalledTimes(blocked);
    },
  );
}, 60000);
