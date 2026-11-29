import { DisclosureChevron } from '@/src/components/core/DisclosureChevron';
import { MoneyText } from '@/src/components/shared/MoneyText';
import { Icon, AppText, Badge, PressScaleTouchable } from '@/src/components/core';
import { AppConfig, Size, Spacing, Typography } from '@/src/constants';
import { useEaseInLayoutAnimation } from '@/src/hooks/useEaseInLayoutAnimation';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { useTheme } from '@/src/hooks/use-theme';
import { formatDaySeparator, formatReconciledTime } from '@/src/utils/dateFormatting';
import { StyleSheet, View } from 'react-native';
import {
  signColorKey,
  signPrefix,
  type FlowSign,
} from '@/src/domain/accounting/presentationPolicy';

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
  const netSign: FlowSign = (netAmount || 0) > 0 ? 1 : (netAmount || 0) < 0 ? -1 : 0;

  return (
    <PressScaleTouchable
      onPress={() => {
        prepareLayoutAnimation();
        onToggle?.();
      }}
      accessibilityRole="button"
      accessibilityLabel={`${label}${hasStats ? `, ${AppConfig.strings.journal.transactionCount(count!)}` : ''}`}
      accessibilityHint={isCollapsed ? 'Expands this day' : 'Collapses this day'}
      accessibilityState={{ expanded: !isCollapsed }}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <View style={styles.content}>
        <View style={styles.leftContent}>
          <AppText variant="caption" color="secondary" weight="semibold" style={styles.text}>
            {label.toUpperCase()}
          </AppText>
          <View style={styles.subLabelRow}>
            {hasStats && (
              <AppText variant="caption" color="secondary" style={styles.statCount}>
                {AppConfig.strings.journal.transactionCount(count)}
              </AppText>
            )}
            {isCollapsed && reconciledAt && (
              <View style={styles.reconciledBadgeWrapper}>
                <Badge variant="success" size="sm" icon={Icon.ShieldCheck}>
                  {formatReconciledTime(reconciledAt, resolvedHourCycle)}
                </Badge>
              </View>
            )}
          </View>
        </View>

        <View style={styles.rightContent}>
          {hasStats && count > 1 && netAmount !== 0 && currencyCode && (
            <MoneyText
              amount={Math.abs(netAmount)}
              currencyCode={currencyCode}
              prefix={signPrefix(netSign) || undefined}
              variant="caption"
              weight="semibold"
              style={[
                styles.netAmount,
                {
                  color: netSign === 0 ? theme.textSecondary : theme[signColorKey(netSign)],
                },
              ]}
            />
          )}
          <DisclosureChevron
            expanded={!isCollapsed}
            direction="list"
            size={Size.xs}
            color={theme.textSecondary}
          />
        </View>
      </View>
    </PressScaleTouchable>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: Size.touchTarget,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  leftContent: {
    flex: 1,
  },
  rightContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  text: {
    letterSpacing: Typography.letterSpacing.wide,
  },
  statCount: {
    fontSize: Typography.sizes.xs,
    marginTop: Spacing.xs / 2,
  },
  netAmount: {
    fontSize: Typography.sizes.xs,
  },
  subLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: Spacing.xs / 2,
    gap: Spacing.sm,
  },
  reconciledBadgeWrapper: {
    marginLeft: Spacing.xs / 2,
  },
});
