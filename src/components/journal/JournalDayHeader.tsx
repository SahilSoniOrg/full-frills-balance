import { ListSectionAmount } from '@/src/components/shared/ListSectionAmount';
import { ListSectionHeader } from '@/src/components/shared/ListSectionHeader';
import { Icon, Badge } from '@/src/components/core';
import { AppConfig, Spacing } from '@/src/constants';
import { Box } from '@/src/design-system';
import { useEaseInLayoutAnimation } from '@/src/hooks/useEaseInLayoutAnimation';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { useTheme } from '@/src/hooks/use-theme';
import { formatDaySeparator, formatReconciledTime } from '@/src/utils/dateFormatting';
import { StyleSheet } from 'react-native';

export interface JournalDayHeaderProps {
  date: number;
  isCollapsed?: boolean;
  onToggle?: () => void;
  count?: number;
  netAmount?: number;
  currencyCode?: string;
  reconciledAt?: number | null;
}

export function JournalDayHeader({
  date,
  isCollapsed,
  onToggle,
  count,
  netAmount,
  currencyCode,
  reconciledAt,
}: JournalDayHeaderProps) {
  const { theme } = useTheme();
  const { resolvedHourCycle } = useHourCyclePrefs();
  const prepareLayoutAnimation = useEaseInLayoutAnimation();
  const label = formatDaySeparator(date);

  const hasStats = count !== undefined && netAmount !== undefined;
  const subtitle = hasStats ? AppConfig.strings.journal.transactionCount(count) : undefined;

  return (
    <ListSectionHeader
      size="sm"
      title={label.toUpperCase()}
      subtitle={subtitle}
      expanded={!isCollapsed}
      onToggle={() => {
        prepareLayoutAnimation();
        onToggle?.();
      }}
      accessibilityLabel={subtitle ? `${label}, ${subtitle}` : label}
      accessibilityHint={isCollapsed ? 'Expands this day' : 'Collapses this day'}
      style={[styles.container, { backgroundColor: theme.background }]}
      status={
        isCollapsed && reconciledAt ? (
          <Box marginLeft={Spacing.xs / 2}>
            <Badge variant="success" size="sm" icon={Icon.ShieldCheck}>
              {formatReconciledTime(reconciledAt, resolvedHourCycle)}
            </Badge>
          </Box>
        ) : null
      }
      amount={
        hasStats && count > 1 && netAmount !== 0 && currencyCode ? (
          <ListSectionAmount kind="netFlow" amount={netAmount} currencyCode={currencyCode} />
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: Spacing.lg,
  },
});
