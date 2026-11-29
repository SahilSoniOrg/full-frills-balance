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
  /** Trailing value before the chevron (e.g. MoneyText / amount). */
  amount?: ReactNode;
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
  /** Theme token or raw color for the chevron. Defaults to textSecondary. */
  chevronColor?: string;
  /** When false, omit the chevron (e.g. text-trailing disclosures). Default true. */
  showChevron?: boolean;
}

/** In-section row that shows or hides the content below it. */
export function DisclosureToggle({
  label,
  labelContent,
  meta,
  amount,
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
  chevronColor,
  showChevron = true,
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
      {amount != null ? amount : null}
      {showChevron ? (
        <DisclosureChevron expanded={expanded} size={chevronSize} color={chevronColor} />
      ) : null}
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
