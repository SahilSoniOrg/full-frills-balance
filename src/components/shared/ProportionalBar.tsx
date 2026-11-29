import { Shape, Spacing } from '@/src/constants';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

interface ProportionalBarProps extends Pick<
  ViewProps,
  'accessibilityElementsHidden' | 'importantForAccessibility'
> {
  width: ViewStyle['width'];
  trackColor: string;
  fillColor: string;
  testID?: string;
  trackStyle?: StyleProp<ViewStyle>;
}

export function ProportionalBar({
  width,
  trackColor,
  fillColor,
  testID,
  trackStyle,
  accessibilityElementsHidden,
  importantForAccessibility,
}: ProportionalBarProps) {
  return (
    <View
      accessibilityElementsHidden={accessibilityElementsHidden}
      importantForAccessibility={importantForAccessibility}
      style={[styles.track, { backgroundColor: trackColor }, trackStyle]}
    >
      <View testID={testID} style={[styles.fill, { width, backgroundColor: fillColor }]} />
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
});
