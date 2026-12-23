import { Icon, AppCard, AppText, IconButton } from '@/src/components/core';
import { AppConfig, ChromeMotion, Shape, Spacing } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { ModalBackdrop } from './ModalBackdrop';
import { ModalHost } from './ModalHost';
import { ModalActionsSurfaceContext } from './ModalActions';
import { MotiView } from 'moti';
import React, { useEffect, useMemo } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
  type KeyboardAvoidingViewProps,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { KeyboardAwareScrollView } from '@/src/design-system/KeyboardAwareScrollView';
import { SafeAreaScope, useWindowSafeAreaLayout } from '@/src/design-system/SafeArea';

const SHEET_DISMISS_DISTANCE = 80;
const SHEET_DISMISS_VELOCITY = 600;
const SHEET_DRAG_ACTIVATION = 6;

const modalLayout = Platform.select<{
  sheetMaxWidth: ViewStyle['maxWidth'];
  keyboardBehavior?: KeyboardAvoidingViewProps['behavior'];
}>({
  web: { sheetMaxWidth: AppConfig.layout.popupModalMaxWidth },
  ios: { sheetMaxWidth: '100%', keyboardBehavior: 'padding' },
  default: { sheetMaxWidth: '100%' },
});

const useNativeModalByDefault =
  process.env.NODE_ENV !== 'test' &&
  !(Platform.OS === 'android' && process.env.EXPO_PUBLIC_E2E === '1');

interface ModalSurfaceProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** Android back / iOS swipe-dismiss; defaults to `onClose`. */
  onRequestClose?: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxHeightPercent?: number;
  accessibilityCloseLabel?: string;
  closeTestID?: string;
  contentTestID?: string;
  backdropTestID?: string;
  fixedHeight?: boolean;
  scrollable?: boolean;
  useNativeModal?: boolean;
  position?: 'center' | 'bottomSheet';
  /** Native Modal animation for overlay enter/exit. Moti owns the card spring. */
  animationType?: 'fade' | 'slide' | 'none';
  contentStyle?: StyleProp<ViewStyle>;
  /** Fires once the surface has closed and a follow-up can be presented. */
  onDismiss?: () => void;
  keyboardAvoiding?: boolean;
}

/** Canonical card, dialog, and bottom-sheet frame for app-owned popup surfaces. */
export function ModalSurface({
  visible,
  title,
  onClose,
  onRequestClose,
  children,
  footer,
  maxHeightPercent = AppConfig.layout.popupModalHeightPercent,
  accessibilityCloseLabel = 'Close dialog',
  closeTestID,
  contentTestID,
  backdropTestID,
  fixedHeight = true,
  scrollable = true,
  useNativeModal = useNativeModalByDefault,
  position = 'center',
  animationType = 'fade',
  contentStyle,
  onDismiss,
  keyboardAvoiding = false,
}: ModalSurfaceProps) {
  const { theme } = useTheme();
  const { bottomSpacing, insets } = useWindowSafeAreaLayout();
  const isBottomSheet = position === 'bottomSheet';
  const edgeToEdge = useNativeModal && Platform.OS === 'android' && !isBottomSheet;
  const reduceMotion = useReducedMotion();
  const dragY = useSharedValue(0);

  useEffect(() => {
    if (visible) dragY.set(0);
  }, [visible, dragY]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isBottomSheet)
        .activeOffsetY(SHEET_DRAG_ACTIVATION)
        .failOffsetX([-20, 20])
        .onUpdate(event => {
          'worklet';
          dragY.set(Math.max(0, event.translationY));
        })
        .onEnd(event => {
          'worklet';
          dragY.set(reduceMotion ? 0 : withSpring(0, { damping: 24, stiffness: 320 }));
          if (
            event.translationY > SHEET_DISMISS_DISTANCE ||
            event.velocityY > SHEET_DISMISS_VELOCITY
          ) {
            runOnJS(onClose)();
          }
        })
        .onFinalize((_event, success) => {
          'worklet';
          if (!success) {
            dragY.set(reduceMotion ? 0 : withSpring(0, { damping: 24, stiffness: 320 }));
          }
        }),
    [dragY, isBottomSheet, onClose, reduceMotion],
  );

  const animatedDragStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.get() }],
  }));

  const sheetFrom = isBottomSheet
    ? { opacity: 0.92, translateY: ChromeMotion.sheetRisePx }
    : {
        opacity: 0,
        translateY: Spacing.sm,
        scale: ChromeMotion.dialogFromScale,
      };

  const headerContent = (
    <View style={isBottomSheet ? styles.dragHeader : undefined}>
      {isBottomSheet ? (
        <View
          style={styles.grabHandleContainer}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View style={[styles.grabHandle, { backgroundColor: theme.borderStrong }]} />
        </View>
      ) : null}
      <View style={styles.header}>
        <AppText
          variant="heading"
          fontRole="display"
          accessibilityRole="header"
          style={styles.title}
        >
          {title}
        </AppText>
        <IconButton
          name={Icon.Close}
          variant="clear"
          iconColor={theme.textSecondary}
          onPress={onClose}
          accessibilityLabel={accessibilityCloseLabel}
          testID={closeTestID}
        />
      </View>
    </View>
  );

  const sheetBody = (
    <AppCard
      elevation="lg"
      padding="lg"
      radius="xxl"
      style={[
        styles.modalCard,
        isBottomSheet ? styles.modalCardBottomSheet : styles.modalCardCenter,
        fixedHeight ? styles.modalCardFixed : styles.modalCardFit,
        footer
          ? styles.modalCardFooterFlush
          : isBottomSheet && { paddingBottom: bottomSpacing.sheet },
        { backgroundColor: theme.surface },
      ]}
    >
      {isBottomSheet ? (
        <GestureDetector gesture={panGesture}>{headerContent}</GestureDetector>
      ) : (
        headerContent
      )}

      {scrollable ? (
        <KeyboardAwareScrollView
          useNativeScrollView
          keyboardAware={keyboardAvoiding}
          keyboardShouldPersistTaps={keyboardAvoiding ? 'handled' : undefined}
          testID={contentTestID}
          contentContainerStyle={[styles.scrollContent, contentStyle]}
          style={fixedHeight ? styles.scrollFixed : styles.scrollFit}
          // Fit-height dialogs must still scroll once content hits maxHeight (small phones).
          showsVerticalScrollIndicator
          nestedScrollEnabled
        >
          {children}
        </KeyboardAwareScrollView>
      ) : (
        <View testID={contentTestID} style={[styles.staticContent, contentStyle]}>
          {children}
        </View>
      )}

      {footer ? (
        <View
          style={[
            styles.footerSlot,
            (fixedHeight || isBottomSheet) && styles.footerDivider,
            { borderTopColor: theme.borderSubtle },
            isBottomSheet && { paddingBottom: bottomSpacing.sheet },
          ]}
        >
          {footer}
        </View>
      ) : null}
    </AppCard>
  );

  const sheetStyle: StyleProp<ViewStyle> = [
    isBottomSheet ? styles.modalContainerBottomSheet : styles.modalContainerCenter,
    fixedHeight ? { height: `${maxHeightPercent}%` } : { maxHeight: `${maxHeightPercent}%` },
  ];

  const draggableBody = isBottomSheet ? (
    <Animated.View
      style={[styles.dragWrapper, fixedHeight && styles.modalCardFixed, animatedDragStyle]}
    >
      {sheetBody}
    </Animated.View>
  ) : (
    sheetBody
  );

  const sheet = reduceMotion ? (
    <View style={sheetStyle}>{draggableBody}</View>
  ) : (
    <MotiView
      from={sheetFrom}
      animate={{ opacity: 1, translateY: 0, scale: 1 }}
      transition={ChromeMotion.sheetSpring}
      style={sheetStyle}
    >
      {draggableBody}
    </MotiView>
  );

  const Overlay = keyboardAvoiding ? KeyboardAvoidingView : View;
  const content = (
    <GestureHandlerRootView style={styles.gestureRoot}>
      <Overlay
        {...(keyboardAvoiding ? { behavior: modalLayout.keyboardBehavior } : {})}
        {...(!useNativeModal ? { accessibilityViewIsModal: visible, 'aria-modal': visible } : {})}
        style={[
          styles.overlay,
          isBottomSheet ? styles.overlayBottomSheet : styles.overlayCenter,
          { backgroundColor: theme.overlay },
          edgeToEdge && {
            paddingTop: insets.top + Spacing.lg,
            paddingBottom: insets.bottom + Spacing.lg,
            paddingLeft: insets.left + Spacing.lg,
            paddingRight: insets.right + Spacing.lg,
          },
        ]}
      >
        <ModalBackdrop
          onPress={onClose}
          testID={backdropTestID}
          accessibilityLabel={accessibilityCloseLabel}
        />
        <SafeAreaScope window consumedEdges={isBottomSheet ? ['bottom'] : []}>
          <ModalActionsSurfaceContext.Provider value={position}>
            {sheet}
          </ModalActionsSurfaceContext.Provider>
        </SafeAreaScope>
      </Overlay>
    </GestureHandlerRootView>
  );

  return (
    <ModalHost
      visible={visible}
      useNativeModal={useNativeModal}
      transparent
      statusBarTranslucent={edgeToEdge}
      navigationBarTranslucent={edgeToEdge}
      dialogTitle={title}
      animationType={reduceMotion ? 'none' : animationType}
      onRequestClose={onRequestClose ?? onClose}
      onDismiss={onDismiss}
    >
      {content}
    </ModalHost>
  );
}

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
  },
  overlay: {
    flex: 1,
  },
  overlayCenter: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  overlayBottomSheet: {
    justifyContent: 'flex-end',
    alignItems: 'center',
    padding: 0,
  },
  modalContainerCenter: {
    width: '100%',
    maxWidth: AppConfig.layout.popupModalMaxWidth,
    flexShrink: 1,
  },
  modalContainerBottomSheet: {
    width: '100%',
    maxWidth: modalLayout.sheetMaxWidth,
    flexShrink: 1,
  },
  dragWrapper: {
    width: '100%',
    flexShrink: 1,
    maxHeight: '100%',
  },
  modalCard: {
    width: '100%',
  },
  modalCardFooterFlush: {
    paddingBottom: 0,
  },
  modalCardCenter: {
    borderRadius: Shape.radius.lg,
  },
  modalCardBottomSheet: {
    paddingTop: 0,
    borderTopLeftRadius: Shape.radius.xxl,
    borderTopRightRadius: Shape.radius.xxl,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  modalCardFixed: {
    height: '100%',
  },
  modalCardFit: {
    maxHeight: '100%',
    // Keep header/footer visible; let the scroll region absorb overflow.
    overflow: 'hidden',
    flexShrink: 1,
  },
  dragHeader: {
    paddingTop: Spacing.sm,
  },
  grabHandleContainer: {
    alignItems: 'center',
    paddingBottom: Spacing.sm,
  },
  grabHandle: {
    width: Spacing.xxxxl,
    height: Spacing.xs,
    borderRadius: Shape.radius.full,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
    flexShrink: 0,
    gap: Spacing.sm,
  },
  title: {
    flex: 1,
  },
  scrollFixed: {
    marginTop: Spacing.md,
    flex: 1,
    minHeight: 0,
  },
  scrollFit: {
    marginTop: Spacing.md,
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    // Bound the scroller to the card's maxHeight so tall confirm bodies scroll
    // instead of clipping on small screens.
    maxHeight: '100%',
  },
  scrollContent: {
    gap: Spacing.md,
    paddingBottom: Spacing.md,
    flexGrow: 0,
  },
  staticContent: {
    marginTop: Spacing.md,
    gap: Spacing.md,
  },
  footerSlot: {
    flexShrink: 0,
    marginHorizontal: -Spacing.lg,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.lg,
  },
  footerDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
