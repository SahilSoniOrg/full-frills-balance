import { Shape, Size, Spacing } from '@/src/constants';
import { triggerPressHaptic } from '@/src/design-system/haptics';
import { resolveThemeColor } from '@/src/design-system/utils';
import type { ComponentVariant } from '@/src/design-system/variants';
import { useTheme } from '@/src/hooks/use-theme';
import type { IconName } from '@/src/types/domainIcons';
import { memo, type ReactNode } from 'react';
import { Keyboard, StyleSheet, type ViewStyle } from 'react-native';
import { AppIcon } from './AppIcon';
import { AppText } from './AppText';
import { PressScaleTouchable } from './PressScaleTouchable';

interface FilterChipButtonProps {
  label: string;
  /** Secondary caption (e.g. amount). When set with `tone`, the caption carries the money tint. */
  caption?: string;
  icon?: IconName;
  /** Custom leading node (e.g. AccountAvatar). Wins over `icon` when provided. */
  leading?: ReactNode;
  trailingIcon?: IconName;
  isActive?: boolean;
  /** Colors icon + label with the variant’s main money/status color. Shell stays neutral. */
  tone?: ComponentVariant;
  /** Tighter padding/gap for dense strips (people linked accounts, etc.). */
  density?: 'default' | 'compact';
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress: () => void;
  onLongPress?: () => void;
  style?: ViewStyle;
  testID?: string;
}

export const FilterChipButton = memo(
  ({
    label,
    caption,
    icon,
    leading,
    trailingIcon,
    isActive,
    tone,
    density = 'default',
    accessibilityLabel,
    accessibilityHint,
    onPress,
    onLongPress,
    style,
    testID,
  }: FilterChipButtonProps) => {
    const { theme, getVariantColors } = useTheme();
    const accent = !isActive && tone ? getVariantColors(tone).main : null;
    const onPrimary = resolveThemeColor(theme, theme.onPrimary || theme.surface);
    const iconColor = isActive
      ? onPrimary
      : (accent ?? resolveThemeColor(theme, theme.textSecondary));
    // With a caption, keep the primary label neutral and put the money tint on the caption.
    const labelColor = isActive
      ? onPrimary
      : caption
        ? resolveThemeColor(theme, theme.text)
        : (accent ?? resolveThemeColor(theme, theme.text));
    const captionColor = isActive
      ? onPrimary
      : (accent ?? resolveThemeColor(theme, theme.textSecondary));
    const isCompact = density === 'compact';

    return (
      <PressScaleTouchable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ selected: !!isActive }}
        onPress={() => {
          Keyboard.dismiss();
          if (!isActive) triggerPressHaptic('selection');
          onPress();
        }}
        onLongPress={
          onLongPress
            ? () => {
                Keyboard.dismiss();
                triggerPressHaptic('selection');
                onLongPress();
              }
            : undefined
        }
        style={style}
        surfaceStyle={[
          styles.container,
          isCompact && styles.containerCompact,
          {
            backgroundColor: resolveThemeColor(theme, isActive ? theme.primary : theme.surface),
            borderColor: resolveThemeColor(theme, isActive ? theme.primary : theme.borderSubtle),
          },
        ]}
      >
        {leading ??
          (icon ? (
            <AppIcon name={icon} size={isCompact ? Size.xxs : Size.xs} color={iconColor} />
          ) : null)}
        <AppText
          variant="caption"
          weight={isActive ? 'semibold' : 'medium'}
          style={{ color: labelColor }}
        >
          {label}
        </AppText>
        {caption ? (
          <AppText variant="caption" weight="medium" style={{ color: captionColor }}>
            {caption}
          </AppText>
        ) : null}
        {trailingIcon && (
          <AppIcon name={trailingIcon} size={isCompact ? Size.xxs : Size.xs} color={iconColor} />
        )}
      </PressScaleTouchable>
    );
  },
);

FilterChipButton.displayName = 'FilterChipButton';

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Shape.radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  containerCompact: {
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs,
  },
});
