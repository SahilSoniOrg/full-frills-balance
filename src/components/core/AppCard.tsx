import { ColorKey, ElevationKey, OpacityKey, RadiusKey } from '@/src/constants/design-tokens';
import { Box, BoxBaseProps, type SurfaceColor } from '@/src/design-system/Box';
import { extractBoxProps } from '@/src/design-system/utils';
import { forwardRef } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

export type AppCardBaseProps = BoxBaseProps & {
  elevation?: ElevationKey;
  radius?: RadiusKey;
  variant?: 'default' | 'secondary' | 'outline' | 'ghost';
  background?: SurfaceColor;
  backgroundOpacity?: OpacityKey | number;
  borderColor?: ColorKey;
} & Omit<ViewProps, keyof BoxBaseProps>;

const CARD_VARIANTS: Record<NonNullable<AppCardBaseProps['variant']>, Partial<BoxBaseProps>> = {
  default: {
    background: 'surface',
    borderColor: 'borderSubtle',
    borderWidth: StyleSheet.hairlineWidth,
    shadow: 'sm',
  },
  secondary: {
    background: 'surfaceSecondary',
    borderColor: 'borderSubtle',
    borderWidth: StyleSheet.hairlineWidth,
    shadow: 'none',
  },
  outline: {
    background: 'transparent',
    borderColor: 'border',
    borderWidth: 1,
    shadow: 'none',
  },
  ghost: {
    background: 'primary',
    backgroundOpacity: 'ghost',
    borderColor: 'primary',
    borderWidth: 1,
    shadow: 'none',
  },
};

export type AppCardProps = AppCardBaseProps;

export const AppCard = forwardRef<View, AppCardProps>((initialProps, ref) => {
  const {
    elevation: elevationProp,
    radius = 'lg',
    variant = 'default',
    children,
    ...propsWithoutCardProps
  } = initialProps;

  const { boxProps, restProps } = extractBoxProps(propsWithoutCardProps);

  const {
    style,
    background: backgroundProp,
    backgroundOpacity: backgroundOpacityProp,
    borderColor: borderColorProp,
    borderWidth: borderWidthProp,
    borderRadius,
    overflow,
    shadow: shadowProp,
    padding: paddingProp,
    ...remainingBoxProps
  } = boxProps;

  const paddingValue = paddingProp ?? 'lg';
  const variantConfig = CARD_VARIANTS[variant];
  const isTransparentOverride = backgroundProp === 'transparent' && variant !== 'outline';
  const resolvedElevation: ElevationKey | undefined =
    elevationProp === 'none' ? 'none' : elevationProp || shadowProp || variantConfig.shadow;
  const resolvedBackground = backgroundProp || variantConfig.background;
  const resolvedBackgroundOpacity = backgroundOpacityProp || variantConfig.backgroundOpacity;
  const resolvedBorderColor =
    borderColorProp || (isTransparentOverride ? undefined : variantConfig.borderColor);
  const resolvedBorderWidth =
    borderWidthProp ?? (isTransparentOverride ? undefined : variantConfig.borderWidth);

  return (
    <Box
      ref={ref}
      {...remainingBoxProps}
      {...restProps}
      style={style}
      background={resolvedBackground}
      backgroundOpacity={resolvedBackgroundOpacity}
      borderColor={resolvedBorderColor}
      borderWidth={resolvedBorderWidth}
      borderRadius={borderRadius ?? radius}
      shadow={resolvedElevation}
      overflow={overflow ?? 'hidden'}
      padding={paddingValue}
    >
      {children}
    </Box>
  );
});

AppCard.displayName = 'AppCard';
