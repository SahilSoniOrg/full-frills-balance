import { AppSegmentedControl, ListGroup, ListRow } from '@/src/components/core';
import { Icon } from '@/src/types/domainIcons';
import { FontSelectorView } from '@/src/features/settings/components/FontSelectorView';
import { HourCycleSelectorView } from '@/src/features/settings/components/HourCycleSelectorView';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import { ThemeSelectorView } from '@/src/features/settings/components/ThemeSelectorView';
import { WordingSelectorView } from '@/src/features/settings/components/WordingSelectorView';
import {
  useAppearanceSettingsViewModel,
  type AppearanceSettingsViewModel,
} from '@/src/features/settings/hooks/useAppearanceSettingsViewModel';
import { useAppStrings } from '@/src/hooks/useCopyTone';

interface AppearanceSettingsViewProps {
  vm: AppearanceSettingsViewModel;
}

export function AppearanceSettingsView({ vm }: AppearanceSettingsViewProps) {
  const strings = useAppStrings();
  const modeOptions = [
    { id: 'system', label: strings.settings.appearance.modeSystem },
    { id: 'light', label: strings.settings.appearance.modeLight },
    { id: 'dark', label: strings.settings.appearance.modeDark },
  ] as const;

  return (
    <SettingsLayout title={strings.settings.sections.appearance}>
      <ThemeSelectorView themeId={vm.themeId} setThemeId={vm.setThemeId} />

      <ListGroup variant="plain">
        <ListRow
          icon={Icon.Sliders}
          focusId="mode"
          title={strings.settings.appearance.modeTitle}
          subtitle={strings.settings.appearance.modeDesc}
        >
          <AppSegmentedControl
            options={modeOptions}
            value={vm.themePreference}
            onChange={vm.setThemePreference}
            flex
            size="md"
          />
        </ListRow>
      </ListGroup>

      <HourCycleSelectorView
        hourCyclePreference={vm.hourCyclePreference}
        resolvedHourCycle={vm.resolvedHourCycle}
        setHourCyclePreference={vm.setHourCyclePreference}
        focusId="time-format"
      />

      <FontSelectorView fontId={vm.fontId} setFontId={vm.setFontId} />

      <WordingSelectorView copyTone={vm.copyTone} setCopyTone={vm.setCopyTone} />

      <ListGroup variant="plain" header={strings.settings.sections.displayOptions}>
        <ListRow
          focusId="reduce-motion"
          icon={Icon.Pause}
          title={strings.settings.reduceMotion.title}
          subtitle={strings.settings.reduceMotion.description}
          testID="settings-reduce-motion-toggle"
          trailing={
            <ListRow.Toggle value={vm.reduceMotion} onValueChange={vm.onToggleReduceMotion} />
          }
        />
        <ListRow
          focusId="compact-account-picker"
          icon={Icon.Wallet}
          title={strings.settings.accountPicker.title}
          subtitle={strings.settings.accountPicker.description}
          trailing={
            <ListRow.Toggle
              value={vm.useCompactAccountPicker}
              onValueChange={vm.onToggleCompactAccountPicker}
            />
          }
        />
        <ListRow
          focusId="account-statistics"
          icon={Icon.BarChart}
          title={strings.settings.stats.title}
          subtitle={strings.settings.stats.description}
          trailing={
            <ListRow.Toggle
              value={vm.showAccountMonthlyStats}
              onValueChange={vm.onToggleAccountMonthlyStats}
            />
          }
        />
        <ListRow
          focusId="safe-to-spend-chart"
          icon={Icon.TrendingUp}
          title={strings.settings.stsChart.title}
          subtitle={strings.settings.stsChart.description}
          testID="settings-sts-chart-toggle"
          trailing={
            <ListRow.Toggle
              value={vm.showSafeToSpendChart}
              onValueChange={vm.onToggleSafeToSpendChart}
            />
          }
        />
      </ListGroup>
    </SettingsLayout>
  );
}

export default function AppearanceSettingsScreen() {
  const vm = useAppearanceSettingsViewModel();
  return <AppearanceSettingsView vm={vm} />;
}
