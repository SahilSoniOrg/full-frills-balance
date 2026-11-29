import { ChromeMotion } from '@/src/constants';
import { SegmentedProportionalBar } from '@/src/components/shared/SegmentedProportionalBar';
import { resolveThemeColor } from '@/src/design-system/utils';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { MotiView } from 'moti';

interface SafeToSpendBreakdownBarProps {
  effectiveTotal: number;
  committedTotal: number;
  committedLiabilities: number;
  safeToSpend: number;
}

/** Stacked STS composition bar — soft Moti settle on paint (skipped under reduce motion). */
export const SafeToSpendBreakdownBar = ({
  effectiveTotal,
  committedTotal,
  committedLiabilities,
  safeToSpend,
}: SafeToSpendBreakdownBarProps) => {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();

  if (effectiveTotal <= 0) {
    return null;
  }

  const segments = [
    { key: 'committed', weight: committedTotal, color: theme.warning },
    { key: 'liabilities', weight: committedLiabilities, color: theme.error },
    { key: 'safe', weight: safeToSpend, color: theme.primary },
  ].filter(segment => segment.weight > 0);

  if (segments.length === 0) {
    return null;
  }

  const bar = (
    <SegmentedProportionalBar
      segments={segments}
      testID="safe-to-spend-breakdown-bar"
      style={{ height: 10, backgroundColor: resolveThemeColor(theme, 'pureInverse', 'active') }}
    />
  );

  if (reduceMotion) {
    return bar;
  }

  return (
    <MotiView
      from={{ opacity: 0, scale: ChromeMotion.panelFromScale }}
      animate={{ opacity: 1, scale: 1 }}
      transition={ChromeMotion.sheetSpring}
    >
      {bar}
    </MotiView>
  );
};
