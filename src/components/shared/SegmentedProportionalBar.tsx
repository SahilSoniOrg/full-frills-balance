import { Shape, Spacing } from '@/src/constants';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

type SegmentedProportionalBarProps = Pick<
  ViewProps,
  'accessibilityElementsHidden' | 'importantForAccessibility' | 'testID'
> & {
  segments: readonly { key: string; weight: number; color: string }[];
  variant?: 'joined' | 'separated';
  style?: StyleProp<ViewStyle>;
};

export function SegmentedProportionalBar({
  segments,
  variant = 'joined',
  style,
  ...viewProps
}: SegmentedProportionalBarProps) {
  const separated = variant === 'separated';
  return (
    <View {...viewProps} style={[styles.track, separated && styles.separated, style]}>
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

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    height: Spacing.xs,
    borderRadius: Shape.radius.full,
    overflow: 'hidden',
  },
  separated: { gap: Spacing.xs, height: Spacing.sm, borderRadius: Shape.radius.xs },
  segment: { height: '100%' },
  roundedSegment: { borderRadius: Shape.radius.xs },
});
