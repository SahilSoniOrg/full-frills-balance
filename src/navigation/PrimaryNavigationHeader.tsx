import { AppIcon, PersonAvatar, PressScaleTouchable } from '@/src/components/core';
import { BorderWidth, Size } from '@/src/constants';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { useTheme } from '@/src/hooks/use-theme';
import {
  PRIMARY_NAVIGATION_TRIGGER_SIZE,
  usePrimaryNavigation,
} from '@/src/navigation/primaryNavigation';
import { useGlobalSyncStatus } from '@/src/hooks/useSyncStatus';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import Animated from 'react-native-reanimated';
import { activeSpaceSync } from './activeSpaceSync';
import { getReadableColor } from '@/src/design-system/colorMath';
import { StyleSheet, View } from 'react-native';

export function PrimaryNavigationHeader() {
  const navigation = usePrimaryNavigation();
  const workplace = useOptionalWorkplace();
  const { theme } = useTheme();
  const sync = activeSpaceSync(useGlobalSyncStatus(), workplace?.activeWorkplace.id);
  const reduceMotion = useReducedMotion();
  const selectionMode = navigation?.selectionModeActive ?? false;
  const switching = workplace?.isSwitchingWorkplace ?? false;
  const fullName = workplace?.activeWorkplace.name ?? 'Workplace';
  const identity = navigation?.userName.trim() || 'User';
  const expanded = navigation?.drawerVisible ?? false;
  const disabled = !navigation?.openDrawer || selectionMode || switching;

  return (
    <PressScaleTouchable
      nativeID="primary-navigation-header-trigger"
      testID="primary-navigation-header-trigger"
      onPress={() => navigation?.openDrawer()}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`Open navigation drawer. ${identity}. Active workplace: ${fullName}. ${sync.label}`}
      accessibilityHint="Shows workplace, personal, and device navigation"
      accessibilityState={{ expanded, disabled }}
      aria-expanded={expanded}
      style={[styles.trigger, disabled && styles.disabled]}
    >
      <View style={styles.avatar}>
        <PersonAvatar name={identity} />
        {sync.busy ? (
          <Animated.View
            pointerEvents="none"
            testID="avatar-sync-ring"
            style={[
              styles.ring,
              { borderColor: theme.primary, borderLeftColor: 'transparent' },
              !reduceMotion && rotation,
            ]}
          />
        ) : null}
        <View
          testID={`avatar-badge-${sync.icon}`}
          pointerEvents="none"
          style={[styles.menuCue, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <AppIcon
            name={sync.icon}
            size={Size.iconXs}
            color={getReadableColor(theme[sync.tone], theme.surface, 3)}
          />
        </View>
      </View>
    </PressScaleTouchable>
  );
}

const rotation = {
  animationName: {
    from: { transform: [{ rotate: '0deg' }] },
    to: { transform: [{ rotate: '360deg' }] },
  },
  animationDuration: 1000,
  animationTimingFunction: 'linear',
  animationIterationCount: 'infinite',
} as const;

const styles = StyleSheet.create({
  trigger: { width: PRIMARY_NAVIGATION_TRIGGER_SIZE, height: PRIMARY_NAVIGATION_TRIGGER_SIZE },
  avatar: {
    width: PRIMARY_NAVIGATION_TRIGGER_SIZE,
    height: PRIMARY_NAVIGATION_TRIGGER_SIZE,
    flexShrink: 0,
  },
  ring: {
    ...StyleSheet.absoluteFill,
    borderRadius: PRIMARY_NAVIGATION_TRIGGER_SIZE / 2,
    borderWidth: BorderWidth.medium,
  },
  menuCue: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: Size.md,
    height: Size.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Size.md / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.65 },
});
