import {
  ColorKey,
  ElevationKey,
  getElevationStyle,
  OpacityKey,
  RadiusKey,
  Shape,
  Spacing,
  SpacingKey,
} from '@/src/constants/design-tokens';
import { useTheme } from '@/src/hooks/use-theme';
import React, { forwardRef, useMemo } from 'react';
import { StyleProp, View, type ViewProps, type ViewStyle } from 'react-native';
import {
  extractBoxProps,
  resolveMarginSpacing,
  resolvePaddingSpacing,
  resolveRadius,
  resolveThemeColor,
} from './utils';

export type SpecialColor = 'transparent';
export type SurfaceColor = ColorKey | SpecialColor;

export type BoxBaseProps = {
  padding?: SpacingKey | number;
  paddingHorizontal?: SpacingKey | number;
  paddingVertical?: SpacingKey | number;
  paddingTop?: SpacingKey | number;
  paddingRight?: SpacingKey | number;
  paddingBottom?: SpacingKey | number;
  paddingLeft?: SpacingKey | number;

  margin?: SpacingKey | number | 'auto';
  marginHorizontal?: SpacingKey | number | 'auto';
  marginVertical?: SpacingKey | number | 'auto';
  marginTop?: SpacingKey | number | 'auto';
  marginRight?: SpacingKey | number | 'auto';
  marginBottom?: SpacingKey | number | 'auto';
  marginLeft?: SpacingKey | number | 'auto';

  borderRadius?: RadiusKey | number;
  borderTopLeftRadius?: RadiusKey | number;
  borderTopRightRadius?: RadiusKey | number;
  borderBottomLeftRadius?: RadiusKey | number;
  borderBottomRightRadius?: RadiusKey | number;

  background?: SurfaceColor;
  backgroundOpacity?: OpacityKey | number;
  unsafe_backgroundRaw?: string;
  shadow?: ElevationKey;

  flex?: number;
  flexDirection?: ViewStyle['flexDirection'];
  alignItems?: ViewStyle['alignItems'];
  justifyContent?: ViewStyle['justifyContent'];
  flexWrap?: ViewStyle['flexWrap'];
  flexGrow?: number;
  flexShrink?: number;
  flexBasis?: ViewStyle['flexBasis'];
  gap?: SpacingKey | number;
  alignSelf?: ViewStyle['alignSelf'];

  width?: ViewStyle['width'];
  height?: ViewStyle['height'];
  minWidth?: ViewStyle['minWidth'];
  minHeight?: ViewStyle['minHeight'];
  maxWidth?: ViewStyle['maxWidth'];
  maxHeight?: ViewStyle['maxHeight'];

  position?: ViewStyle['position'];
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
  zIndex?: number;

  overflow?: ViewStyle['overflow'];
  opacity?: number;
  borderColor?: SurfaceColor;
  borderWidth?: number;
  borderTopWidth?: number;
  borderBottomWidth?: number;
  borderLeftWidth?: number;
  borderRightWidth?: number;
  style?: StyleProp<ViewStyle>;
};

export type BoxViewProps = BoxBaseProps &
  Omit<ViewProps, keyof BoxBaseProps | 'style'> & {
    ref?: React.Ref<View>;
  };
export type BoxProps = BoxViewProps;

const BoxInner = forwardRef<View, BoxProps>((initialProps, ref) => {
  const { boxProps, restProps } = extractBoxProps(initialProps);
  const {
    padding,
    paddingHorizontal,
    paddingVertical,
    paddingTop,
    paddingRight,
    paddingBottom,
    paddingLeft,
    margin,
    marginHorizontal,
    marginVertical,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    borderRadius,
    borderTopLeftRadius,
    borderTopRightRadius,
    borderBottomLeftRadius,
    borderBottomRightRadius,
    background,
    backgroundOpacity,
    unsafe_backgroundRaw,
    shadow,
    flex,
    flexDirection,
    alignItems,
    justifyContent,
    flexWrap,
    flexGrow,
    flexShrink,
    flexBasis,
    gap,
    alignSelf,
    width,
    height,
    minWidth,
    minHeight,
    maxWidth,
    maxHeight,
    position,
    top,
    right,
    bottom,
    left,
    zIndex,
    overflow,
    opacity,
    borderColor,
    borderWidth,
    borderTopWidth,
    borderBottomWidth,
    borderLeftWidth,
    borderRightWidth,
    style,
  } = boxProps;

  const { children, ...finalRestProps } = restProps;

  const { theme, shape, spacing, getElevationStyle: resolveElevation } = useTheme();
  const radiusScale = shape?.radius ?? Shape.radius;
  const spacingScale = spacing ?? Spacing;

  const boxStyles = useMemo(() => {
    const resolvedStyles: ViewStyle = {
      padding: resolvePaddingSpacing(padding, spacingScale),
      paddingHorizontal: resolvePaddingSpacing(paddingHorizontal, spacingScale),
      paddingVertical: resolvePaddingSpacing(paddingVertical, spacingScale),
      paddingTop: resolvePaddingSpacing(paddingTop, spacingScale),
      paddingRight: resolvePaddingSpacing(paddingRight, spacingScale),
      paddingBottom: resolvePaddingSpacing(paddingBottom, spacingScale),
      paddingLeft: resolvePaddingSpacing(paddingLeft, spacingScale),

      margin: resolveMarginSpacing(margin, spacingScale) as ViewStyle['margin'],
      marginHorizontal: resolveMarginSpacing(
        marginHorizontal,
        spacingScale,
      ) as ViewStyle['marginHorizontal'],
      marginVertical: resolveMarginSpacing(
        marginVertical,
        spacingScale,
      ) as ViewStyle['marginVertical'],
      marginTop: resolveMarginSpacing(marginTop, spacingScale) as ViewStyle['marginTop'],
      marginRight: resolveMarginSpacing(marginRight, spacingScale) as ViewStyle['marginRight'],
      marginBottom: resolveMarginSpacing(marginBottom, spacingScale) as ViewStyle['marginBottom'],
      marginLeft: resolveMarginSpacing(marginLeft, spacingScale) as ViewStyle['marginLeft'],

      borderRadius: resolveRadius(borderRadius, radiusScale),
      borderCurve:
        borderRadius !== undefined ||
        borderTopLeftRadius !== undefined ||
        borderTopRightRadius !== undefined ||
        borderBottomLeftRadius !== undefined ||
        borderBottomRightRadius !== undefined
          ? 'continuous'
          : undefined,
      borderTopLeftRadius: resolveRadius(borderTopLeftRadius, radiusScale),
      borderTopRightRadius: resolveRadius(borderTopRightRadius, radiusScale),
      borderBottomLeftRadius: resolveRadius(borderBottomLeftRadius, radiusScale),
      borderBottomRightRadius: resolveRadius(borderBottomRightRadius, radiusScale),

      backgroundColor: unsafe_backgroundRaw
        ? resolveThemeColor(theme, unsafe_backgroundRaw, backgroundOpacity)
        : resolveThemeColor(theme, background, backgroundOpacity),

      flex,
      flexDirection,
      alignItems,
      justifyContent,
      flexWrap,
      flexGrow,
      flexShrink,
      flexBasis,
      gap: resolvePaddingSpacing(gap, spacingScale),
      alignSelf,

      width,
      height,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,

      position,
      top,
      right,
      bottom,
      left,
      zIndex,

      overflow,
      opacity,
      borderColor: resolveThemeColor(theme, borderColor),
      borderWidth,
      borderTopWidth,
      borderBottomWidth,
      borderLeftWidth,
      borderRightWidth,
    };

    if (shadow && shadow !== 'none') {
      const elevationStyle = resolveElevation
        ? resolveElevation(shadow as ElevationKey)
        : getElevationStyle(theme, shadow as ElevationKey);
      Object.assign(resolvedStyles, elevationStyle);
    }

    return resolvedStyles;
  }, [
    theme,
    radiusScale,
    spacingScale,
    resolveElevation,
    padding,
    paddingHorizontal,
    paddingVertical,
    paddingTop,
    paddingRight,
    paddingBottom,
    paddingLeft,
    margin,
    marginHorizontal,
    marginVertical,
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    borderRadius,
    borderTopLeftRadius,
    borderTopRightRadius,
    borderBottomLeftRadius,
    borderBottomRightRadius,
    background,
    backgroundOpacity,
    unsafe_backgroundRaw,
    shadow,
    flex,
    flexDirection,
    alignItems,
    justifyContent,
    flexWrap,
    flexGrow,
    flexShrink,
    flexBasis,
    gap,
    alignSelf,
    width,
    height,
    minWidth,
    minHeight,
    maxWidth,
    maxHeight,
    position,
    top,
    right,
    bottom,
    left,
    zIndex,
    overflow,
    opacity,
    borderColor,
    borderWidth,
    borderTopWidth,
    borderBottomWidth,
    borderLeftWidth,
    borderRightWidth,
  ]);

  const resolvedStyle = [boxStyles, style];

  return (
    <View
      ref={ref}
      style={resolvedStyle}
      {...(finalRestProps as Omit<ViewProps, keyof BoxBaseProps | 'style'>)}
    >
      {children as React.ReactNode}
    </View>
  );
});

BoxInner.displayName = 'Box';

export const Box = BoxInner;
