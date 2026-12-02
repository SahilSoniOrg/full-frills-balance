import { AppIcon } from '@/src/components/core/AppIcon';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import { Shape, Size, Spacing } from '@/src/constants/design-tokens';
import { useTheme } from '@/src/hooks/use-theme';
import type { IconName } from '@/src/types/domainIcons';
import {
  Keyboard,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export type IconButtonVariant = 'primary' | 'surface' | 'clear' | 'error' | 'success';

export type IconButtonProps = Omit<PressableProps, 'children' | 'accessibilityLabel' | 'style'> & {
  style?: StyleProp<ViewStyle>;
  /** Icon-only control: screen readers have nothing else to announce. */
  accessibilityLabel: string;
  name: IconName;
  size?: number;
  variant?: IconButtonVariant;
  iconColor?: string;
};

type VariantConfig = {
  backgroundColor: ViewStyle['backgroundColor'];
  iconColor: string;
  borderColor?: string;
  borderWidth?: number;
};

const VARIANTS: Record<
  IconButtonVariant,
  (
    theme: ReturnType<typeof useTheme>['theme'],
    getVariantColors: ReturnType<typeof useTheme>['getVariantColors'],
    disabled: boolean,
  ) => VariantConfig
> = {
  primary: (theme, _getVariantColors, disabled) => ({
    backgroundColor: disabled ? theme.surfaceSecondary : theme.primary,
    iconColor: disabled ? theme.textTertiary : theme.onPrimary,
  }),
  surface: (theme, _getVariantColors, disabled) => ({
    backgroundColor: disabled ? theme.surfaceSecondary : theme.surface,
    iconColor: disabled ? theme.textTertiary : theme.text,
    borderColor: theme.borderSubtle,
    borderWidth: StyleSheet.hairlineWidth,
  }),
  clear: (theme, _getVariantColors, disabled) => ({
    backgroundColor: 'transparent',
    iconColor: disabled ? theme.textTertiary : theme.primary,
  }),
  error: (theme, getVariantColors, disabled) => ({
    backgroundColor: disabled ? theme.surfaceSecondary : theme.error,
    iconColor: disabled ? theme.textTertiary : getVariantColors('error').contrast,
  }),
  success: (theme, getVariantColors, disabled) => ({
    backgroundColor: disabled ? theme.surfaceSecondary : theme.success,
    iconColor: disabled ? theme.textTertiary : getVariantColors('success').contrast,
  }),
};

export function IconButton({
  name,
  size = Size.md,
  variant = 'surface',
  iconColor,
  style,
  onPress,
  disabled,
  ...props
}: IconButtonProps) {
  const { theme, getVariantColors } = useTheme();

  const config = VARIANTS[variant](theme, getVariantColors, disabled ?? false);
  const finalIconColor = iconColor ?? config.iconColor;

  return (
    <PressScaleTouchable
      {...props}
      onPress={e => {
        Keyboard.dismiss();
        onPress?.(e);
      }}
      style={style}
      surfaceStyle={[
        styles.button,
        {
          backgroundColor: config.backgroundColor,
          borderColor: config.borderColor,
          borderWidth: config.borderWidth,
        },
      ]}
      hitSlop={{ top: Spacing.sm, bottom: Spacing.sm, left: Spacing.sm, right: Spacing.sm }}
      disabled={disabled}
      accessibilityRole={props.accessibilityRole ?? 'button'}
      accessibilityState={{ ...props.accessibilityState, disabled: disabled ?? undefined }}
    >
      <AppIcon name={name} size={size} color={finalIconColor} />
    </PressScaleTouchable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: Size.xl,
    height: Size.xl,
    borderRadius: Shape.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
