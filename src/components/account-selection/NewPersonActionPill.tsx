import { AppIcon, AppText, PressScaleTouchable } from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { Shape, Size, Spacing } from '@/src/constants/design-tokens';
import { useTheme } from '@/src/hooks/use-theme';
import { Icon } from '@/src/types/domainIcons';
import { StyleSheet } from 'react-native';

export function NewPersonActionPill({ onPress }: { onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <PressScaleTouchable
      testID="account-picker-new-person-button"
      accessibilityRole="button"
      accessibilityLabel={AppConfig.strings.accounts.picker.newPerson}
      onPress={onPress}
      surfaceStyle={[
        styles.pill,
        {
          borderColor: theme.accentStrong,
          backgroundColor: theme.accentFill,
        },
      ]}
    >
      <AppIcon name={Icon.Plus} size={Size.iconXs} color={theme.primary} />
      <AppText variant="caption" weight="semibold" color="primary">
        {AppConfig.strings.accounts.picker.newPerson}
      </AppText>
    </PressScaleTouchable>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: Size.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs,
    borderRadius: Shape.radius.full,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
});
