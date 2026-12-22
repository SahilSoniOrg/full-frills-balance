import { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { AppIcon, AppTabs, AppText, Icon, type TabOption } from '@/src/components/core';
import { coveredInteractionProps } from '@/src/components/shared/coveredInteractionProps';
import { usePersistentTabChrome } from '@/src/components/layout/PersistentTabChrome';
import { PrivacyScopeProvider } from '@/src/contexts/PrivacyScope';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { Size, Spacing } from '@/src/constants';
import { useTheme } from '@/src/hooks/use-theme';
import { PrimaryNavigationHeader } from '@/src/navigation/PrimaryNavigationHeader';
import {
  PRIMARY_NAVIGATION_TRIGGER_SIZE,
  useHasMultipleWorkplaces,
} from '@/src/navigation/primaryNavigation';
import {
  PRIMARY_PAGES,
  primaryPageFromRouteName,
  primaryPagesInGroup,
} from '@/src/navigation/primaryPages';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { HomeV2PagePicker } from './HomeV2PagePicker';

/** Identity and screen actions above the active group’s page tabs. */
export function HomeV2Header({
  activeRouteName,
  pageProgress,
  onNavigate,
  isTransitioning,
  covered = false,
}: {
  activeRouteName: string;
  pageProgress: SharedValue<number>;
  onNavigate: (routeName: string) => void;
  isTransitioning: boolean;
  /** Covered by selection chrome in the pager frame — do not re-detect selection here. */
  covered?: boolean;
}) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { activeWorkplace } = useWorkplace();
  const hasMultipleWorkplaces = useHasMultipleWorkplaces();
  const chrome = usePersistentTabChrome(activeRouteName);
  const [actionWidths, setActionWidths] = useState<Readonly<Record<string, number>>>({});
  const reportWidth = useCallback((routeName: string, width: number) => {
    setActionWidths(previous =>
      Math.abs((previous[routeName] ?? 0) - width) < 1
        ? previous
        : { ...previous, [routeName]: width },
    );
  }, []);
  const searching = !!chrome?.isSearchActive;
  const activePage = primaryPageFromRouteName(activeRouteName);
  const siblingPages = useMemo(
    () => (activePage ? primaryPagesInGroup(activePage.group) : []),
    [activePage],
  );
  const siblingOptions = useMemo<readonly TabOption<string>[]>(
    () =>
      siblingPages.map(sibling => ({
        id: sibling.routeName,
        label: sibling.title,
        pageIndex: sibling.order,
      })),
    [siblingPages],
  );
  const showSiblingTabs = !searching && siblingOptions.length > 1;
  const widths = PRIMARY_PAGES.map(page =>
    Math.max(Size.touchTarget, actionWidths[page.routeName] ?? 0),
  );
  const actionLayout = useAnimatedStyle(() => {
    if (searching) return { width: undefined, flex: 1 };
    const progress = Math.max(0, Math.min(widths.length - 1, pageProgress.value));
    const from = Math.floor(progress);
    const to = Math.min(widths.length - 1, from + 1);
    return { width: widths[from] + (widths[to] - widths[from]) * (progress - from), flex: 0 };
  });

  return (
    <View
      testID="home-v2-header"
      {...coveredInteractionProps(covered)}
      style={[covered && styles.coveredToolbar, { backgroundColor: theme.background }]}
    >
      <View
        style={[
          styles.toolbar,
          {
            minHeight: Math.ceil((Size.buttonLg + Spacing.xs) * Math.max(1, fontScale)),
          },
        ]}
      >
        <PrimaryNavigationHeader />
        {!searching ? (
          <HomeV2PagePicker
            activeRouteName={activeRouteName}
            disabled={isTransitioning || covered}
            onNavigate={onNavigate}
          >
            <View style={{ height: Math.ceil(Size.lg * Math.max(1, fontScale)) }}>
              {PRIMARY_PAGES.map((page, index) => (
                <HeaderTitle key={page.id} index={index} pageProgress={pageProgress} />
              ))}
            </View>
            {hasMultipleWorkplaces ? (
              <AppText
                variant="caption"
                color="secondary"
                numberOfLines={1}
                ellipsizeMode="tail"
                testID="primary-navigation-workplace-name"
              >
                {activeWorkplace.name}
              </AppText>
            ) : null}
          </HomeV2PagePicker>
        ) : null}
        <Animated.View style={[styles.actions, actionLayout]} pointerEvents="none" />
        <View style={styles.actionOverlay} pointerEvents="box-none">
          {PRIMARY_PAGES.map((page, index) => (
            <HeaderActions
              key={page.id}
              routeName={page.routeName}
              index={index}
              pageProgress={pageProgress}
              reportWidth={reportWidth}
              expanded={searching}
              interactive={!covered && !isTransitioning && activeRouteName === page.routeName}
            />
          ))}
        </View>
      </View>
      {showSiblingTabs && activePage ? (
        <AppTabs
          key={activePage.group}
          options={siblingOptions}
          value={activeRouteName}
          pageProgress={pageProgress}
          onChange={routeName => {
            if (covered || isTransitioning || routeName === activeRouteName) return;
            onNavigate(routeName);
          }}
          testID="home-v2-sibling-tabs"
        />
      ) : null}
    </View>
  );
}

function HeaderTitle({
  index,
  pageProgress,
}: {
  index: number;
  pageProgress: SharedValue<number>;
}) {
  const { theme } = useTheme();
  const page = PRIMARY_PAGES[index];
  const paired = primaryPagesInGroup(page.group).length > 1;
  const animation = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.abs(pageProgress.value - index)),
  }));
  return (
    <Animated.View
      style={[styles.titleLayer, animation]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.titleLine}>
        <AppText variant="heading" fontRole="display" numberOfLines={1} style={styles.title}>
          {page.title}
        </AppText>
        {paired ? (
          <AppIcon name={Icon.ChevronDown} size={Size.iconXs} color={theme.textSecondary} />
        ) : null}
      </View>
    </Animated.View>
  );
}

function HeaderActions({
  routeName,
  index,
  pageProgress,
  interactive,
  reportWidth,
  expanded,
}: {
  routeName: string;
  index: number;
  pageProgress: SharedValue<number>;
  interactive: boolean;
  expanded: boolean;
  reportWidth: (routeName: string, width: number) => void;
}) {
  const chrome = usePersistentTabChrome(routeName);
  const page = PRIMARY_PAGES[index];
  const animation = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.abs(pageProgress.value - index)),
  }));
  return (
    <Animated.View
      style={[styles.actionLayer, expanded && styles.expandedLayer, animation]}
      {...coveredInteractionProps(!interactive)}
    >
      <PrivacyScopeProvider scopeKey={page.id}>
        <View
          onLayout={event => {
            if (!expanded) reportWidth(routeName, event.nativeEvent.layout.width);
          }}
          style={chrome?.isSearchActive ? styles.expandedActions : undefined}
        >
          {chrome?.headerActions}
        </View>
      </PrivacyScopeProvider>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  coveredToolbar: { opacity: 0 },
  toolbar: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  titleLayer: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  title: { flexShrink: 1, minWidth: 0 },
  actions: { alignSelf: 'stretch', minHeight: Size.touchTarget, flexShrink: 0 },
  // Measure controls against the toolbar, not their animated spacer. Otherwise
  // a narrow initial spacer can constrain the very width we're trying to read.
  actionOverlay: {
    position: 'absolute',
    top: Spacing.xs,
    bottom: Spacing.xs,
    right: Spacing.lg,
    left: Spacing.lg + PRIMARY_NAVIGATION_TRIGGER_SIZE + Spacing.sm,
  },
  actionLayer: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  expandedLayer: { left: 0 },
  expandedActions: { width: '100%' },
});
