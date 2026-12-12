import { AppIcon, AppText } from '@/src/components/core';
import { coveredInteractionProps } from '@/src/components/shared/coveredInteractionProps';
import { AppConfig, Opacity, Shape, Size, Spacing } from '@/src/constants';
import { useKeyboard } from '@/src/design-system/Keyboard';
import { useWindowSafeAreaLayout } from '@/src/design-system/SafeArea';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useTheme } from '@/src/hooks/use-theme';
import { PRIMARY_TABS, primaryTabFromRouteName } from '@/src/navigation/primaryNavigation';
import { PRIMARY_GROUP_DEFAULT_ROUTE, PRIMARY_PAGES } from '@/src/navigation/primaryPages';
import { getReadableColor, withOpacity } from '@/src/design-system/colorMath';
import { toast } from '@/src/services/feedback/alerts';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { ContextualAddMenu, type ContextualAddAction } from './ContextualAddMenu';
import { PrimaryDestination, primaryNavigationPresentation } from './primaryNavigationPresentation';

const TAB_BAR_ROW_HEIGHT = Size.buttonXl;
const ADD_LIFT = Spacing.lg;
const ADD_SLOT_SIZE = Size.fab;

export type PrimaryTabBarProps = {
  routes: readonly { key: string; name: string }[];
  activeRouteName: string;
  emitTabPress: (routeKey: string) => boolean;
  emitTabLongPress: (routeKey: string) => void;
  onNavigateToPage: (routeName: string) => void;
  isSwitching: boolean;
  isTransitioning: boolean;
  /** Continuous six-leaf native position. */
  pageProgress: SharedValue<number>;
  onAddAction: (action: ContextualAddAction) => void;
  /** Covered by a full-pager overlay such as selection chrome. */
  covered?: boolean;
};

export function PrimaryTabBar({
  routes,
  activeRouteName,
  emitTabPress,
  emitTabLongPress,
  onNavigateToPage,
  isSwitching,
  isTransitioning,
  pageProgress,
  onAddAction,
  covered = false,
}: PrimaryTabBarProps) {
  useCopyTone();
  const { theme } = useTheme();
  const { isKeyboardVisible } = useKeyboard();
  const { insets } = useWindowSafeAreaLayout();
  const activeTab = primaryTabFromRouteName(activeRouteName) ?? 'dashboard';
  const barColor = theme.surface;

  if (isKeyboardVisible) return null;

  const renderTab = (copy: (typeof PRIMARY_TABS)[number]) => {
    const selected = activeTab === copy.tab;
    const targetRouteName = PRIMARY_GROUP_DEFAULT_ROUTE[copy.tab];
    const targetRoute = routes.find(route => route.name === targetRouteName);
    const disabled = covered || isSwitching || !targetRoute;
    const onPress = () => {
      if (!targetRoute) return;
      const prevented = emitTabPress(targetRoute.key);
      if ((activeRouteName !== targetRouteName || isTransitioning) && !prevented) {
        onNavigateToPage(targetRouteName);
      }
    };
    return (
      <PrimaryDestination
        key={copy.tab}
        kind="tab"
        routeName={targetRouteName}
        current={selected}
        disabled={disabled}
        onPress={onPress}
        onLongPress={() => {
          if (targetRoute) emitTabLongPress(targetRoute.key);
          toast.info(AppConfig.strings.navigation.tabDescriptions[copy.tab], {
            key: 'navigation-help',
          });
        }}
        accessibilityLabel={AppConfig.strings.navigation.tabAccessibilityLabel(copy.label)}
        accessibilityHint={AppConfig.strings.navigation.tabDescriptions[copy.tab]}
        testID={`tab-${copy.tab}`}
        style={styles.tabItem}
      >
        <TabVisual copy={copy} pageProgress={pageProgress} barColor={barColor} />
      </PrimaryDestination>
    );
  };

  return (
    <View
      testID="primary-tab-bar"
      {...coveredInteractionProps(covered)}
      style={[
        styles.tabBar,
        covered && styles.coveredTabBar,
        {
          backgroundColor: barColor,
          borderTopColor: theme.borderHairline,
          boxShadow: `0px -1px 6px ${withOpacity(theme.shadow, Opacity.selection)}`,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left + Spacing.xs,
          paddingRight: insets.right + Spacing.xs,
        },
      ]}
      {...primaryNavigationPresentation.tabListProps}
    >
      <View style={styles.tabRow}>
        {PRIMARY_TABS.slice(0, 2).map(renderTab)}
        <View style={styles.addItem}>
          <View
            style={[
              styles.addCollar,
              {
                backgroundColor: barColor,
                borderColor: theme.borderHairline,
              },
            ]}
          >
            <ContextualAddMenu
              key={activeRouteName}
              primaryTab={activeTab}
              disabled={covered || isSwitching || isTransitioning}
              bottomOffset={ADD_LIFT}
              onAction={onAddAction}
            />
          </View>
        </View>
        {PRIMARY_TABS.slice(2).map(renderTab)}
      </View>
    </View>
  );
}

/** Both paints stay mounted: native progress blends selection without React per frame. */
function TabVisual({
  copy,
  pageProgress,
  barColor,
}: {
  copy: (typeof PRIMARY_TABS)[number];
  pageProgress: SharedValue<number>;
  barColor: string;
}) {
  const { theme } = useTheme();
  const indices = PRIMARY_PAGES.flatMap((page, index) => (page.group === copy.tab ? [index] : []));
  const first = indices[0];
  const last = indices[indices.length - 1];
  // Group ranges hold selection steady across sibling leaves.
  const selectionProgress = useDerivedValue(() =>
    Math.max(0, 1 - Math.max(first - pageProgress.value, pageProgress.value - last, 0)),
  );
  const emphasis = useAnimatedStyle(() => ({ opacity: selectionProgress.value }));
  const inactive = useAnimatedStyle(() => ({ opacity: 1 - selectionProgress.value }));
  const inactiveColor = getReadableColor(theme.textSecondary, barColor);
  const selectedColor = getReadableColor(theme.primary, barColor);
  return (
    <View
      style={styles.tabVisual}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[styles.tabVisual, inactive]}>
        <View collapsable={false} style={styles.tabIcon}>
          <AppIcon name={copy.icon} size={Size.iconSm} color={inactiveColor} strokeWidth={2} />
        </View>
        <AppText
          variant="caption"
          weight="medium"
          style={[styles.tabLabel, { color: inactiveColor }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          {copy.label}
        </AppText>
      </Animated.View>
      <Animated.View style={[styles.selectedVisual, emphasis]}>
        <View collapsable={false} style={styles.tabIcon}>
          <AppIcon name={copy.icon} size={Size.iconSm} color={selectedColor} strokeWidth={2.5} />
        </View>
        <AppText
          variant="caption"
          weight="semibold"
          style={[styles.tabLabel, { color: selectedColor }]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          {copy.label}
        </AppText>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  coveredTabBar: { opacity: 0 },
  tabBar: {
    overflow: 'visible',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tabRow: {
    minHeight: TAB_BAR_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    zIndex: 1,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    minHeight: TAB_BAR_ROW_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: Spacing.sm,
  },
  tabVisual: { width: '100%', alignItems: 'center', gap: Spacing.xs },
  selectedVisual: { ...StyleSheet.absoluteFill, alignItems: 'center', gap: Spacing.xs },
  tabIcon: {
    width: Size.lg,
    height: Size.iconMd,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    textAlign: 'center',
    width: '100%',
  },
  addItem: {
    width: ADD_SLOT_SIZE,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ translateY: -ADD_LIFT }],
    zIndex: 2,
  },
  addCollar: {
    padding: Spacing.xs,
    borderRadius: Shape.radius.xxl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
