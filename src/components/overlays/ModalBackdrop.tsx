import { Platform, Pressable, StyleSheet, View, type ViewProps } from 'react-native';

type ModalBackdropProps = Pick<ViewProps, 'style' | 'testID' | 'accessibilityLabel'> & {
  onPress: () => void;
};

export const ModalBackdrop = Platform.select({
  web: function PointerBackdrop({ onPress, style, testID }: ModalBackdropProps) {
    const pointerDismiss = { onClick: onPress };
    return (
      <View
        {...pointerDismiss}
        style={[StyleSheet.absoluteFill, style]}
        testID={testID}
        aria-hidden
      />
    );
  },
  default: function NativeBackdrop({
    onPress,
    style,
    testID,
    accessibilityLabel,
  }: ModalBackdropProps) {
    return (
      <Pressable
        onPress={onPress}
        style={[StyleSheet.absoluteFill, style]}
        testID={testID}
        accessible={Boolean(accessibilityLabel)}
        accessibilityElementsHidden={!accessibilityLabel}
        importantForAccessibility={accessibilityLabel ? 'auto' : 'no-hide-descendants'}
        accessibilityRole={accessibilityLabel ? 'button' : undefined}
        accessibilityLabel={accessibilityLabel}
      />
    );
  },
});
