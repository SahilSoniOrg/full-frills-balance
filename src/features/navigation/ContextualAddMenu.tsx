import { AppIcon } from '@/src/components/core/AppIcon';
import { AppText } from '@/src/components/core/AppText';
import { PressScaleTouchable } from '@/src/components/core/PressScaleTouchable';
import { AppConfig, getElevationStyle, Opacity, Shape, Size, Spacing } from '@/src/constants';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { analytics } from '@/src/services/analytics';
import { useTheme } from '@/src/hooks/use-theme';
import { Icon } from '@/src/types/domainIcons';
import type { IconName } from '@/src/types/domainIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { PRIMARY_TABS, type PrimaryTab } from '@/src/navigation/primaryNavigation';
import { usePrimaryPageNavigation } from '@/src/navigation/primaryPageNavigation';
import { ModalBackdrop } from '@/src/components/overlays/ModalBackdrop';
import { ModalHost } from '@/src/components/overlays/ModalHost';
import { useAfterDismiss } from '@/src/components/overlays/useAfterDismiss';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { primaryNavigationPresentation } from './primaryNavigationPresentation';

export type ContextualAddAction =
  | 'expense'
  | 'income'
  | 'transfer'
  | 'account'
  | 'category'
  | 'person'
  | 'budget'
  | 'planned-payment';

export interface ContextualAddMenuProps {
  primaryTab: PrimaryTab;
  disabled?: boolean;
  /** Extra lift so the menu clears the raised Add control. */
  bottomOffset?: number;
  onAction: (action: ContextualAddAction) => void;
}

type MenuAction = {
  action: ContextualAddAction;
  label: string;
  icon: IconName;
  testID?: string;
};

function getJournalActions(): readonly MenuAction[] {
  const journal = AppConfig.strings.journal;
  return [
    {
      action: 'expense',
      label: journal.expense,
      icon: Icon.Receipt,
      testID: 'journal-entry-fab-expense',
    },
    {
      action: 'income',
      label: journal.income,
      icon: Icon.TrendingUp,
      testID: 'journal-entry-fab-income',
    },
    {
      action: 'transfer',
      label: journal.transfer,
      icon: Icon.SwapHorizontal,
      testID: 'journal-entry-fab-transfer',
    },
  ];
}

function getMenuActions(): Record<PrimaryTab, readonly MenuAction[]> {
  const nav = AppConfig.strings.navigation;
  const entities = AppConfig.strings.audit.entityLabels;
  const journalActions = getJournalActions();
  return {
    dashboard: journalActions,
    activity: journalActions,
    accounts: [
      {
        action: 'account',
        label: entities.account,
        icon: Icon.Wallet,
        testID: 'contextual-add-account',
      },
      {
        action: 'person',
        label: 'Person',
        icon: Icon.User,
        testID: 'contextual-add-person',
      },
      {
        action: 'category',
        label: nav.category,
        icon: Icon.Tag,
        testID: 'contextual-add-category',
      },
    ],
    commitments: [
      {
        action: 'budget',
        label: entities.budget,
        icon: Icon.PieChart,
        testID: 'contextual-add-budget',
      },
      {
        action: 'planned-payment',
        label: entities.planned_payment,
        icon: Icon.Calendar,
        testID: 'contextual-add-planned-payment',
      },
    ],
  };
}

/** A tab-aware Add control and blocking contextual creation menu. */
export function ContextualAddMenu({
  primaryTab,
  disabled = false,
  bottomOffset = 0,
  onAction,
}: ContextualAddMenuProps) {
  useCopyTone();
  const journal = AppConfig.strings.journal;
  const nav = AppConfig.strings.navigation;
  const { theme } = useTheme();
  const workplaceName = useWorkplace().activeWorkplace.name;
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const afterDismiss = useAfterDismiss();
  const setPageSwipeLock = usePrimaryPageNavigation()?.setPageSwipeLock;
  useEffect(() => {
    const lockId = 'contextual-add-menu';
    setPageSwipeLock?.(lockId, open);
    return () => setPageSwipeLock?.(lockId, false);
  }, [open, setPageSwipeLock]);
  const actions = getMenuActions()[primaryTab];
  const isJournalTab = primaryTab === 'dashboard' || primaryTab === 'activity';
  const tabLabel = PRIMARY_TABS.find(item => item.tab === primaryTab)?.label ?? 'this screen';
  const addHeading = isJournalTab ? nav.addTransactionHeading : nav.addToTab(tabLabel);
  const openAccessibilityLabel = isJournalTab ? journal.newEntryFab.openOptions : addHeading;
  const menuWidth = Math.min(width - Spacing.lg * 2, AppConfig.layout.popupModalMaxWidth);
  const menuBottom = insets.bottom + Size.fab + Spacing.md + bottomOffset;
  const menuMaxHeight = Math.max(0, height - insets.top - Spacing.sm - menuBottom);
  const minimumActionWidth = actions.length * Size.fieldAmount + (actions.length - 1) * Spacing.sm;
  const vertical = menuWidth - Spacing.lg * 2 < minimumActionWidth || fontScale >= 1.2;
  const dismiss = () => {
    afterDismiss.cancel();
    setOpen(false);
  };

  return (
    <>
      <PressScaleTouchable
        testID="contextual-add-trigger"
        onPress={() => {
          afterDismiss.cancel();
          if (isJournalTab) {
            analytics.track('entrypoint_opened', {
              screen: primaryTab,
              entrypoint: 'bottom_action',
            });
          }
          setOpen(true);
        }}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={openAccessibilityLabel}
        accessibilityState={{ expanded: open, disabled }}
        aria-expanded={open}
        hitSlop={{ top: Spacing.md }}
        style={[styles.triggerHitbox, disabled && styles.triggerDisabled]}
        surfaceStyle={[
          styles.trigger,
          { backgroundColor: theme.primary },
          disabled ? undefined : getElevationStyle(theme, 'lg'),
        ]}
      >
        <AppIcon name={Icon.Add} size={Size.iconLg} color={theme.onPrimary} strokeWidth={2.5} />
      </PressScaleTouchable>
      <ModalHost
        visible={open}
        transparent
        animationType={reduceMotion ? 'none' : 'fade'}
        dialogTitle={addHeading}
        onRequestClose={dismiss}
        onDismiss={afterDismiss.onDismiss}
        statusBarTranslucent
        navigationBarTranslucent
      >
        <View style={styles.modalRoot} accessibilityViewIsModal onAccessibilityEscape={dismiss}>
          <ModalBackdrop style={{ backgroundColor: theme.overlay }} onPress={dismiss} />
          <View
            style={[
              styles.menu,
              getElevationStyle(theme, 'lg'),
              {
                width: menuWidth,
                bottom: menuBottom,
                maxHeight: menuMaxHeight,
                backgroundColor: theme.surface,
                borderColor: theme.borderSubtle,
              },
            ]}
          >
            <ScrollView
              style={styles.menuScroll}
              contentContainerStyle={styles.menuContent}
              keyboardShouldPersistTaps="handled"
            >
              <AppText
                variant="subheading"
                weight="semibold"
                style={styles.heading}
                numberOfLines={2}
                accessibilityRole="header"
              >
                {addHeading}
              </AppText>
              <AppText
                variant="caption"
                weight="semibold"
                color="secondary"
                style={styles.context}
                numberOfLines={2}
              >
                {nav.inWorkplace(workplaceName)}
              </AppText>
              <View
                accessibilityRole={primaryNavigationPresentation.addMenuRole}
                accessibilityLabel={`${addHeading}. ${nav.inWorkplace(workplaceName)}`}
                style={[styles.actions, vertical && styles.verticalActions]}
              >
                {actions.map(({ action, label, icon, testID }) => (
                  <PressScaleTouchable
                    key={action}
                    onPress={() => {
                      if (isJournalTab) {
                        analytics.track('entrypoint_selected', {
                          screen: primaryTab,
                          entrypoint: 'bottom_action',
                          target: 'journal_entry',
                        });
                      }
                      afterDismiss.run(() => onAction(action));
                      setOpen(false);
                    }}
                    accessibilityRole={primaryNavigationPresentation.addActionRole}
                    accessibilityLabel={label}
                    testID={testID}
                    style={[styles.actionHitbox, vertical && styles.verticalActionHitbox]}
                    surfaceStyle={[
                      styles.action,
                      vertical && styles.verticalAction,
                      { backgroundColor: theme.surfaceSecondary, borderColor: theme.borderSubtle },
                    ]}
                  >
                    <AppIcon name={icon} size={Size.iconMd} color={theme.primary} />
                    <AppText
                      variant="bodySmall"
                      weight="semibold"
                      style={[styles.actionLabel, vertical && styles.verticalActionLabel]}
                      numberOfLines={2}
                    >
                      {label}
                    </AppText>
                  </PressScaleTouchable>
                ))}
              </View>
            </ScrollView>
          </View>
        </View>
      </ModalHost>
    </>
  );
}

const styles = StyleSheet.create({
  triggerHitbox: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: Size.buttonLg + Spacing.xs,
    minHeight: Size.buttonLg + Spacing.xs,
  },
  triggerDisabled: {
    opacity: Opacity.medium,
  },
  trigger: {
    width: Size.buttonLg + Spacing.xs,
    height: Size.buttonLg + Spacing.xs,
    borderRadius: Shape.radius.xl,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  menu: {
    position: 'absolute',
    alignSelf: 'center',
    borderRadius: Shape.radius.lg,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
  },
  menuScroll: { flexGrow: 0, flexShrink: 1, borderRadius: Shape.radius.lg },
  menuContent: { padding: Spacing.lg },
  heading: { marginBottom: Spacing.xs },
  context: { marginBottom: Spacing.md },
  actions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  verticalActions: { flexDirection: 'column' },
  actionHitbox: {
    flex: 1,
    minWidth: Size.fieldAmount,
  },
  verticalActionHitbox: {
    width: '100%',
    minWidth: 0,
    flexGrow: 0,
    flexBasis: 'auto',
  },
  action: {
    minHeight: Size.touchTargetLg + Spacing.xxxl,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.md,
    borderRadius: Shape.radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
  },
  actionLabel: {
    flexShrink: 1,
    textAlign: 'center',
  },
  verticalAction: {
    minHeight: Size.touchTargetLg,
    flexDirection: 'row',
    paddingHorizontal: Spacing.lg,
    gap: Spacing.md,
  },
  verticalActionLabel: { flex: 1, textAlign: 'left' },
});
