import { AppSegmentedControl, AppText, ListRow, ListGroup } from '@/src/components/core';
import { Inline } from '@/src/design-system';
import { Icon } from '@/src/types/domainIcons';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import {
  HOUR_CYCLE_PREFERENCES,
  type HourCyclePreference,
  type ResolvedHourCycle,
} from '@/src/utils/hourCycle';

type HourCycleSelectorProps = {
  hourCyclePreference: HourCyclePreference;
  resolvedHourCycle: ResolvedHourCycle;
  setHourCyclePreference: (pref: HourCyclePreference) => void;
  focusId?: string;
};

function hourCycleHint(
  copy: ReturnType<typeof useAppStrings>['settings']['appearance'],
  preference: HourCyclePreference,
  resolved: ResolvedHourCycle,
): string {
  if (preference === 'system') {
    return resolved === '12-hour' ? copy.hourCycleHintSystem12 : copy.hourCycleHintSystem24;
  }
  return preference === '12-hour' ? copy.hourCycleHint12 : copy.hourCycleHint24;
}

export function HourCycleSelectorView({
  hourCyclePreference,
  resolvedHourCycle,
  setHourCyclePreference,
  focusId,
}: HourCycleSelectorProps) {
  const strings = useAppStrings();
  const copy = strings.settings.appearance;
  const hourCycleLabels: Record<HourCyclePreference, string> = {
    system: copy.hourCycleSystem,
    '12-hour': copy.hourCycle12,
    '24-hour': copy.hourCycle24,
  };
  const hourCycleOptions = HOUR_CYCLE_PREFERENCES.map(id => ({
    id,
    label: hourCycleLabels[id],
  }));

  return (
    <ListGroup variant="plain">
      <ListRow
        icon={Icon.Clock}
        focusId={focusId}
        title={
          <Inline align="center" gap="sm">
            <AppText variant="body" weight="semibold">
              {copy.hourCycleTitle}
            </AppText>
            <AppText variant="caption" color="secondary">
              {hourCycleHint(copy, hourCyclePreference, resolvedHourCycle)}
            </AppText>
          </Inline>
        }
        subtitle={copy.hourCycleDesc}
      >
        <AppSegmentedControl
          options={hourCycleOptions}
          value={hourCyclePreference}
          onChange={setHourCyclePreference}
          flex
          size="md"
        />
      </ListRow>
    </ListGroup>
  );
}
