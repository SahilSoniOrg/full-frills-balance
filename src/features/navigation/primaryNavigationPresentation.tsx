import { PressScaleTouchable } from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { useCallback, useEffect, type ReactNode } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable } from 'react-native';
import { Drawer } from 'react-native-drawer-layout';
import type {
  NavigationDrawerFrameProps,
  PrimaryDestinationProps,
  PrimaryNavigationPresentation,
} from './primaryNavigationPresentation.types';

export const primaryNavigationPresentation: PrimaryNavigationPresentation = {
  backBehavior: 'none',
  footerKey: routeName => `footer-${routeName}`,
  tabListProps: { accessibilityRole: 'tablist' },
  pagePickerProps: { accessibilityRole: 'menu' },
  supportsPageSwipe: true,
  addMenuRole: 'menu',
  addActionRole: 'menuitem',
};

const footerKeyboardBehavior = Platform.select<'padding'>({ ios: 'padding' });

export function PrimaryPagerFooter({ children }: { children: ReactNode }) {
  return <KeyboardAvoidingView behavior={footerKeyboardBehavior}>{children}</KeyboardAvoidingView>;
}

export function useNavigationBack(enabled: boolean, onBack: () => boolean) {
  useEffect(() => {
    if (!enabled) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => subscription.remove();
  }, [enabled, onBack]);
}

export function PrimaryDestination(props: PrimaryDestinationProps) {
  const { onPress, accessibilityLabel, testID, style, children, current } = props;
  const control = { onPress, accessibilityLabel, testID };

  if (props.kind === 'tab') {
    return (
      <PressScaleTouchable
        {...control}
        disabled={props.disabled}
        onLongPress={props.onLongPress}
        accessibilityRole="tab"
        accessibilityHint={props.accessibilityHint}
        accessibilityState={{ selected: current, disabled: props.disabled }}
        style={style}
        pressScale="subtle"
      >
        {children}
      </PressScaleTouchable>
    );
  }

  return (
    <Pressable
      {...control}
      accessibilityRole="menuitem"
      accessibilityState={{ selected: current }}
      style={({ pressed }) => [style, pressed && { backgroundColor: props.pressedColor }]}
    >
      {children}
    </Pressable>
  );
}

export function NavigationDrawerFrame({
  open,
  onOpen,
  onClose,
  onRequestClose,
  swipeEnabled,
  swipeEdgeWidth,
  drawerStyle,
  drawerContent,
  children,
}: NavigationDrawerFrameProps) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();

  const onBack = useCallback(() => {
    onRequestClose();
    return true;
  }, [onRequestClose]);
  useNavigationBack(open, onBack);

  return (
    <Drawer
      open={open}
      onOpen={onOpen}
      onClose={onClose}
      drawerType="front"
      swipeEnabled={swipeEnabled}
      swipeEdgeWidth={swipeEdgeWidth}
      configureGestureHandler={gesture => {
        Object.assign(gesture.config, {
          activeOffsetXStart: open ? -20 : undefined,
          activeOffsetXEnd: open ? undefined : 20,
          failOffsetXStart: open ? undefined : -20,
          failOffsetXEnd: open ? 20 : undefined,
        });
        return gesture;
      }}
      reduceMotion={reduceMotion}
      drawerStyle={drawerStyle}
      overlayStyle={{ backgroundColor: theme.overlay }}
      overlayAccessibilityLabel={AppConfig.strings.navigation.closeDrawer}
      renderDrawerContent={() => drawerContent}
    >
      {children}
    </Drawer>
  );
}
