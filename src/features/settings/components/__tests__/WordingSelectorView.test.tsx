import { AppConfig, CopyToneIds, DEFAULT_COPY_TONE_ID, setActiveCopyTone } from '@/src/constants';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { ThemeSelectorView } from '@/src/features/settings/components/ThemeSelectorView';
import { WordingSelectorView } from '@/src/features/settings/components/WordingSelectorView';
import { useAppearanceSettingsViewModel } from '@/src/features/settings/hooks/useAppearanceSettingsViewModel';
import { preferences } from '@/src/services/preferences';
import { act, cleanup, fireEvent, render, screen } from '@/src/testing/render';

function WordingHarness() {
  const vm = useAppearanceSettingsViewModel();
  return (
    <ThemeOverride mode="dark">
      <ThemeSelectorView themeId={vm.themeId} setThemeId={vm.setThemeId} />
      <WordingSelectorView copyTone={vm.copyTone} setCopyTone={vm.setCopyTone} />
    </ThemeOverride>
  );
}

describe('WordingSelectorView live tone switching', () => {
  beforeEach(() => {
    act(() => {
      preferences.clearPreferences();
      setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    });
  });

  afterEach(() => {
    cleanup();
    act(() => {
      preferences.clearPreferences();
      setActiveCopyTone(DEFAULT_COPY_TONE_ID);
    });
  });

  it('renders all 4 wording options and updates sibling UI live without restart', () => {
    render(<WordingHarness />);

    expect(screen.getByTestId('settings-wording-friendly')).toBeTruthy();
    expect(screen.getByTestId('settings-wording-playful')).toBeTruthy();
    expect(screen.getByTestId('settings-wording-minimal')).toBeTruthy();
    expect(screen.getByTestId('settings-wording-classic')).toBeTruthy();

    fireEvent.press(screen.getByTestId('settings-wording-classic'));
    expect(preferences.getSnapshot().copyTone).toBe(CopyToneIds.CLASSIC);
    expect(AppConfig.strings.journalDetails.title).toBe('Journal details');
    expect(screen.getByText('Color Theme')).toBeTruthy();

    fireEvent.press(screen.getByTestId('settings-wording-playful'));
    expect(preferences.getSnapshot().copyTone).toBe(CopyToneIds.PLAYFUL);
    expect(AppConfig.strings.journalDetails.title).toBe('Transaction details');

    fireEvent.press(screen.getByTestId('settings-wording-minimal'));
    expect(preferences.getSnapshot().copyTone).toBe(CopyToneIds.MINIMAL);
    expect(screen.getByText('Theme')).toBeTruthy();
  });
});
