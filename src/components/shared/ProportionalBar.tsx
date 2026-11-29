import { Shape, Spacing } from '@/src/constants';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type ProportionalBarSegment = { key: string; weight: number; color: string };

type ProportionalBarBaseProps = Pick<
  ViewProps,
  'accessibilityElementsHidden' | 'importantForAccessibility' | 'testID'
> & {
  style?: StyleProp<ViewStyle>;
};

type ProportionalBarSingleFillProps = ProportionalBarBaseProps & {
  segments?: undefined;
  layout?: never;
  width: ViewStyle['width'];
  trackColor: string;
  fillColor: string;
  trackStyle?: StyleProp<ViewStyle>;
  fillStyle?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

type ProportionalBarSegmentedProps = ProportionalBarBaseProps & {
  segments: readonly ProportionalBarSegment[];
  layout?: 'joined' | 'separated';
  width?: never;
  trackColor?: never;
  fillColor?: never;
  trackStyle?: never;
  fillStyle?: never;
  children?: never;
};

export type ProportionalBarProps = ProportionalBarSingleFillProps | ProportionalBarSegmentedProps;

export function ProportionalBar(props: ProportionalBarProps) {
  if (props.segments) {
    const {
      segments,
      layout = 'joined',
      style,
      accessibilityElementsHidden,
      importantForAccessibility,
      testID,
    } = props;
    const separated = layout === 'separated';
    return (
      <View
        accessibilityElementsHidden={accessibilityElementsHidden}
        importantForAccessibility={importantForAccessibility}
        testID={testID}
        style={[styles.segmentedTrack, separated && styles.separated, style]}
      >
        {segments.map(({ key, weight, color }) => (
          <View
            key={key}
            style={[
              styles.segment,
              { flex: weight, backgroundColor: color },
              separated && styles.roundedSegment,
            ]}
          />
        ))}
      </View>
    );
  }

  const {
    width,
    trackColor,
    fillColor,
    testID,
    trackStyle,
    fillStyle,
    children,
    style,
    accessibilityElementsHidden,
    importantForAccessibility,
  } = props;

  return (
    <View
      accessibilityElementsHidden={accessibilityElementsHidden}
      importantForAccessibility={importantForAccessibility}
      style={[styles.track, { backgroundColor: trackColor }, trackStyle, style]}
    >
      <View
        testID={testID}
        style={[styles.fill, { width, backgroundColor: fillColor }, fillStyle]}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: Spacing.xs,
    borderRadius: Shape.radius.full,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: Shape.radius.full,
  },
  segmentedTrack: {
    flexDirection: 'row',
    height: Spacing.xs,
    borderRadius: Shape.radius.full,
    overflow: 'hidden',
  },
  separated: { gap: Spacing.xs, height: Spacing.sm, borderRadius: Shape.radius.xs },
  segment: { height: '100%' },
  roundedSegment: { borderRadius: Shape.radius.xs },
});
