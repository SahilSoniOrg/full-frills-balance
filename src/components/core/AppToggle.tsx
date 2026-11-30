import { triggerPressHaptic } from '@/src/design-system/haptics';
import { useState, useEffect } from 'react';
import { ChromeMotion, Opacity, Shape } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { Animated, Pressable, StyleSheet } from 'react-native';

export interface AppToggleProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}

/**
 * AppToggle - A premium, custom switch component
 * Provides a more tactile and visually appealing experience than the standard Switch.
 */
export const AppToggle = ({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
}: AppToggleProps) => {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();
  const [animatedValue] = useState(() => new Animated.Value(value ? 1 : 0));

  useEffect(() => {
    animatedValue.stopAnimation();
    if (reduceMotion) {
      animatedValue.setValue(value ? 1 : 0);
      return;
    }
    Animated.spring(animatedValue, {
      toValue: value ? 1 : 0,
      useNativeDriver: false,
      ...ChromeMotion.rnSoftSpring,
    }).start();
  }, [value, animatedValue, reduceMotion]);

  const translateX = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [2, 22],
  });

  const backgroundColor = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [theme.surfaceSecondary, theme.primary],
  });

  const knobColor = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [theme.textSecondary, theme.onPrimary],
  });

  return (
    <Pressable
      style={({ pressed }) => (pressed ? { opacity: Opacity.heavy } : undefined)}
      onPress={() => {
        if (disabled) return;
        triggerPressHaptic('selection');
        onValueChange(!value);
      }}
      disabled={disabled}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
    >
      <Animated.View
        style={[
          styles.container,
          {
            backgroundColor,
            opacity: disabled ? 0.5 : 1,
          },
        ]}
      >
        <Animated.View
          style={[
            styles.circle,
            {
              transform: [{ translateX }],
              backgroundColor: knobColor,
              shadowColor: theme.shadow,
            },
          ]}
        />
      </Animated.View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    width: 48,
    height: 28,
    borderRadius: Shape.radius.full,
    justifyContent: 'center',
    padding: 2,
  },
  circle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    // Subtle shadow for the "knob"
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 1,
    elevation: 2,
  },
});
