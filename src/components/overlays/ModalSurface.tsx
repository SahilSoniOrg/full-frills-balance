import { Icon, AppCard, AppText, IconButton } from '@/src/components/core';
import { AppConfig, ChromeMotion, Shape, Spacing } from '@/src/constants';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { ModalBackdrop } from './ModalBackdrop';
import { ModalHost } from './ModalHost';
import { ModalActionsSurfaceContext } from './ModalActions';
import { MotiView } from 'moti';
import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
  type KeyboardAvoidingViewProps,
} from 'react-native';
import { KeyboardAwareScrollView } from '@/src/design-system/KeyboardAwareScrollView';
import { SafeAreaScope, useWindowSafeAreaLayout } from '@/src/design-system/SafeArea';

const modalLayout = Platform.select<{
  sheetMaxWidth: ViewStyle['maxWidth'];
  keyboardBehavior?: KeyboardAvoidingViewProps['behavior'];
}>({
  web: { sheetMaxWidth: AppConfig.layout.popupModalMaxWidth },
  ios: { sheetMaxWidth: '100%', keyboardBehavior: 'padding' },
  default: { sheetMaxWidth: '100%' },
});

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
  useNativeModal = process.env.NODE_ENV !== 'test',
  position = 'center',
  animationType = 'fade',
  contentStyle,
  onDismiss,
  keyboardAvoiding = false,
}: ModalSurfaceProps) {
  const { theme } = useTheme();
  const { bottomSpacing } = useWindowSafeAreaLayout();
  const isBottomSheet = position === 'bottomSheet';
  const reduceMotion = useReducedMotion();

  const sheetFrom = isBottomSheet
    ? { opacity: 0.92, translateY: ChromeMotion.sheetRisePx }
    : {
        opacity: 0,
        translateY: Spacing.sm,
        scale: ChromeMotion.dialogFromScale,
      };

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
            { borderTopColor: theme.border },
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

  const sheet = reduceMotion ? (
    <View style={sheetStyle}>{sheetBody}</View>
  ) : (
    <MotiView
      from={sheetFrom}
      animate={{ opacity: 1, translateY: 0, scale: 1 }}
      transition={ChromeMotion.sheetSpring}
      style={sheetStyle}
    >
      {sheetBody}
    </MotiView>
  );

  const Overlay = keyboardAvoiding ? KeyboardAvoidingView : View;
  const content = (
    <Overlay
      {...(keyboardAvoiding ? { behavior: modalLayout.keyboardBehavior } : {})}
      {...(!useNativeModal ? { accessibilityViewIsModal: visible, 'aria-modal': visible } : {})}
      style={[
        styles.overlay,
        isBottomSheet ? styles.overlayBottomSheet : styles.overlayCenter,
        { backgroundColor: theme.overlay },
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
  );

  return (
    <ModalHost
      visible={visible}
      useNativeModal={useNativeModal}
      transparent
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
