import { AppText } from '@/src/components/core/AppText';
import { ProportionalBar } from '@/src/components/shared/ProportionalBar';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { Box } from './Box';
import { MotiView } from 'moti';
import { StyleSheet, type ViewProps } from 'react-native';

export interface SetupProgressBarProps {
  readonly label: string;
  readonly current: number;
  readonly total: number;
}

export function SetupProgressBar({ label, current, total }: SetupProgressBarProps) {
  const safeTotal = Math.max(1, total);
  const boundedCurrent = Math.max(1, Math.min(current, safeTotal));
  const ratio = boundedCurrent / safeTotal;

  return (
    <Box
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label.split(' · ').at(-1) ?? label}
      accessibilityValue={{
        min: 1,
        max: safeTotal,
        now: boundedCurrent,
      }}
    >
      <Box
        marginBottom="sm"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AppText variant="body" color="secondary" weight="medium">
          {label}
        </AppText>
      </Box>
      <SetupProgressTrack ratio={ratio} animated />
    </Box>
  );
}

type SetupProgressTrackProps = Pick<
  ViewProps,
  'accessibilityRole' | 'accessibilityLabel' | 'accessibilityValue'
> & {
  ratio: number;
  animated?: boolean;
};

export function SetupProgressTrack({ ratio, animated, ...accessibility }: SetupProgressTrackProps) {
  const reduceMotion = useReducedMotion();
  const { theme } = useTheme();
  const width = `${ratio * 100}%` as const;
  const shouldAnimate = Boolean(animated && !reduceMotion);

  return (
    <ProportionalBar
      {...accessibility}
      width={shouldAnimate ? 0 : width}
      trackColor={theme.border}
      fillColor={theme.primary}
      fillStyle={shouldAnimate ? styles.hiddenFill : undefined}
    >
      {shouldAnimate ? (
        <MotiView
          animate={{ width }}
          transition={{ type: 'timing', duration: 320 }}
          style={[styles.animatedFill, { backgroundColor: theme.primary }]}
        />
      ) : null}
    </ProportionalBar>
  );
}

const styles = StyleSheet.create({
  hiddenFill: { width: 0, opacity: 0 },
  animatedFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
  },
});
