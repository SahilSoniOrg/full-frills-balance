import { Size, Spacing } from '@/src/constants/design-tokens';
import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { AppText } from './AppText';
import { DisclosureChevron } from './DisclosureChevron';
import { PressScaleTouchable } from './PressScaleTouchable';

export interface DisclosureToggleProps {
  label: string;
  labelContent?: ReactNode;
  /** Secondary text before the chevron, e.g. a count or "Show chart". */
  meta?: string | number;
  expanded: boolean;
  onToggle: () => void;
  onLongPress?: () => void;
  delayLongPress?: number;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  surfaceStyle?: StyleProp<ViewStyle>;
  chevronSize?: number;
}

/** In-section row that shows or hides the content below it. */
export function DisclosureToggle({
  label,
  labelContent,
  meta,
  expanded,
  onToggle,
  onLongPress,
  delayLongPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
  surfaceStyle,
  chevronSize,
}: DisclosureToggleProps) {
  return (
    <PressScaleTouchable
      onPress={onToggle}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      pressScale="subtle"
      style={surfaceStyle ? style : [styles.row, style]}
      surfaceStyle={surfaceStyle}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={accessibilityLabel ?? (meta === undefined ? label : `${label}, ${meta}`)}
      accessibilityHint={accessibilityHint}
      testID={testID}
    >
      {labelContent ?? (
        <AppText variant="bodySmall" weight="medium" style={styles.label}>
          {label}
        </AppText>
      )}
      {meta !== undefined ? (
        <AppText variant="caption" color="secondary" tabular>
          {meta}
        </AppText>
      ) : null}
      <DisclosureChevron expanded={expanded} size={chevronSize} />
    </PressScaleTouchable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: Size.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  label: { flex: 1, minWidth: 0 },
});
