import { Badge } from '@/src/components/core';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { AppConfig, Shape, Spacing } from '@/src/constants';
import { StyleProp, StyleSheet, ViewStyle } from 'react-native';

interface EntryEditBannerProps {
  text: string;
  style?: StyleProp<ViewStyle>;
}

export function EntryEditBanner({ text, style }: EntryEditBannerProps) {
  return (
    <NoticeBanner
      tone="warning"
      message={text}
      leading={
        <Badge variant="expense" size="sm">
          {AppConfig.strings.advancedEntry.editing || 'EDITING'}
        </Badge>
      }
      style={[styles.banner, style]}
    />
  );
}

const styles = StyleSheet.create({
  banner: {
    alignItems: 'center',
    marginHorizontal: Spacing.lg,
    marginTop: Spacing.sm,
    borderRadius: Shape.radius.sm,
    padding: Spacing.md,
    gap: Spacing.sm,
  },
});
