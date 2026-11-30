import { AppIcon, AppText, PressScaleTouchable, type IconName } from '@/src/components/core';
import { Opacity, Size, Spacing } from '@/src/constants';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

interface BreakdownDetailRowProps {
  layout: 'income' | 'committed';
  title: string;
  metadata: string;
  icon: IconName;
  iconColor: string;
  amount: ReactNode;
  statusLabel?: string;
  onPress?: () => void;
}

export const BreakdownDetailRow = ({
  layout,
  title,
  metadata,
  icon,
  iconColor,
  amount,
  statusLabel,
  onPress,
}: BreakdownDetailRowProps) => (
  <PressScaleTouchable
    style={[styles.row, layout === 'committed' && styles.committedRow]}
    onPress={onPress}
    disabled={!onPress}
    activeOpacity={Opacity.heavy}
  >
    <View style={[styles.content, layout === 'committed' && styles.committedContent]}>
      <AppText variant="caption" weight="bold">
        {title}
      </AppText>
      <View style={[styles.badgeRow, layout === 'committed' && styles.committedBadgeRow]}>
        <AppIcon name={icon} size={Size.xxs} color={iconColor} />
        <AppText variant="caption" color="secondary">
          {metadata}
        </AppText>
        {statusLabel && (
          <AppText variant="caption" color="success">
            {statusLabel}
          </AppText>
        )}
      </View>
    </View>
    {amount}
  </PressScaleTouchable>
);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  committedRow: {
    alignItems: 'flex-start',
    gap: Spacing.sm,
  },
  content: {
    flex: 1,
  },
  committedContent: {
    gap: Spacing.xs,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  committedBadgeRow: {
    flexWrap: 'wrap',
  },
});
