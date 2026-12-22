import { AppText } from './AppText';
import { PressScaleTouchable } from './PressScaleTouchable';
import { BorderWidth, ChromeMotion, Size, Spacing } from '@/src/constants';
import { Box } from '@/src/design-system';
import { useReducedMotion } from '@/src/hooks/use-reduced-motion';
import { useTheme } from '@/src/hooks/use-theme';
import { triggerPressHaptic } from '@/src/design-system/haptics';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, LayoutChangeEvent, ScrollView, StyleSheet, View } from 'react-native';
import Reanimated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

export interface TabOption<T extends string | number = string> {
  id: T;
  label: string;
  badge?: string | number;
  /** Primary-page index used to track an underline during a native page drag. */
  pageIndex?: number;
}

interface AppTabsProps<T extends string | number> {
  options: readonly TabOption<T>[];
  value: T;
  onChange: (id: T) => void;
  testID?: string;
  pageProgress?: SharedValue<number>;
}

type TabLayout = { x: number; width: number };

type PageIndicatorStop = {
  index: number;
  x: number;
  width: number;
};

/** Underline driven by pager SharedValue — only shareable numbers enter the worklet. */
function PageProgressIndicator({
  pageProgress,
  stops,
  color,
  testID,
}: {
  pageProgress: SharedValue<number>;
  stops: readonly PageIndicatorStop[] | null;
  color: string;
  testID?: string;
}) {
  const pageIndicatorStyle = useAnimatedStyle(() => {
    if (!stops || stops.length < 2) return { width: 0 };
    const first = stops[0];
    const last = stops[stops.length - 1];
    const progress = Math.max(first.index, Math.min(pageProgress.value, last.index));
    let from = first;
    let to = last;
    for (let i = 0; i < stops.length - 1; i += 1) {
      if (progress <= stops[i + 1].index) {
        from = stops[i];
        to = stops[i + 1];
        break;
      }
    }
    const span = to.index - from.index;
    const fraction = span === 0 ? 0 : (progress - from.index) / span;
    return {
      width: from.width + (to.width - from.width) * fraction,
      transform: [{ translateX: from.x + (to.x - from.x) * fraction }],
    };
  }, [stops, pageProgress]);

  return (
    <Reanimated.View
      pointerEvents="none"
      style={[styles.indicator, { backgroundColor: color }, pageIndicatorStyle]}
      testID={testID}
    />
  );
}

function pageIndicatorStops(
  options: readonly TabOption<string | number>[],
  layouts: Partial<Record<string, TabLayout>>,
): PageIndicatorStop[] | null {
  const pages = options
    .filter(option => option.pageIndex !== undefined)
    .slice()
    .sort((a, b) => (a.pageIndex ?? 0) - (b.pageIndex ?? 0));
  if (pages.length < 2) return null;
  const stops: PageIndicatorStop[] = [];
  for (const page of pages) {
    const layout = layouts[String(page.id)];
    if (!layout) return null;
    stops.push({ index: page.pageIndex ?? 0, x: layout.x, width: layout.width });
  }
  return stops;
}

/**
 * Shared header tabs with a springing underline.
 * Track lives inside a horizontal ScrollView so dense tab sets (e.g. Reports V2)
 * stay reachable without a one-off shell — onLayout x stays relative to the track.
 * Selected tabs are scrolled into view after layout / value changes.
 */
function AppTabsComponent<T extends string | number>({
  options,
  value,
  onChange,
  testID,
  pageProgress,
}: AppTabsProps<T>) {
  const { theme } = useTheme();
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<ScrollView>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [layouts, setLayouts] = useState<Partial<Record<string, TabLayout>>>({});
  const [indicatorX] = useState(() => new Animated.Value(0));
  const [indicatorWidth] = useState(() => new Animated.Value(0));
  const hasPlacedIndicator = useRef(false);

  const selectedKey = String(value);
  const selectedLayout = layouts[selectedKey];
  const progressStops = useMemo(
    () => (pageProgress ? pageIndicatorStops(options, layouts) : null),
    [pageProgress, options, layouts],
  );
  useEffect(() => {
    if (!selectedLayout || selectedLayout.width <= 0) return;

    if (reduceMotion || !hasPlacedIndicator.current) {
      indicatorX.setValue(selectedLayout.x);
      indicatorWidth.setValue(selectedLayout.width);
      hasPlacedIndicator.current = true;
    } else {
      indicatorX.stopAnimation();
      indicatorWidth.stopAnimation();
      Animated.parallel([
        Animated.spring(indicatorX, {
          toValue: selectedLayout.x,
          useNativeDriver: false,
          ...ChromeMotion.rnIndicator,
        }),
        Animated.spring(indicatorWidth, {
          toValue: selectedLayout.width,
          useNativeDriver: false,
          ...ChromeMotion.rnIndicator,
        }),
      ]).start();
    }

    if (viewportWidth > 0) {
      // Tab onLayout x is relative to the track; content also has horizontal padding.
      const tabLeftInContent = Spacing.lg + selectedLayout.x;
      const centeredOffset = tabLeftInContent - (viewportWidth - selectedLayout.width) / 2;
      scrollRef.current?.scrollTo({
        x: Math.max(0, centeredOffset),
        animated: !reduceMotion,
      });
    }
  }, [selectedLayout, reduceMotion, indicatorX, indicatorWidth, viewportWidth]);

  const handleTabLayout = (id: T, event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    const key = String(id);
    setLayouts(prev => {
      const current = prev[key];
      if (current && current.x === x && current.width === width) return prev;
      return { ...prev, [key]: { x, width } };
    });
  };

  const handlePress = (id: T) => {
    if (id === value) return;
    triggerPressHaptic('selection');
    onChange(id);
  };

  return (
    <Box borderBottomWidth={1} borderColor="border" accessibilityRole="tablist" testID={testID}>
      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        onLayout={event => {
          setViewportWidth(event.nativeEvent.layout.width);
        }}
        testID={testID ? `${testID}-scroll` : 'tab-scroll'}
      >
        <View style={styles.track}>
          {options.map(option => {
            const isSelected = option.id === value;
            return (
              <PressScaleTouchable
                key={option.id}
                pressScale="none"
                onPress={() => handlePress(option.id)}
                onLayout={event => handleTabLayout(option.id, event)}
                accessibilityRole="tab"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={option.label}
                testID={testID ? `${testID}-item-${option.id}` : `tab-item-${option.id}`}
                style={styles.tab}
              >
                <Box flexDirection="row" alignItems="center" gap="xs">
                  <AppText
                    variant="body"
                    weight="semibold"
                    style={{ color: isSelected ? theme.primary : theme.textSecondary }}
                  >
                    {option.label}
                  </AppText>
                  {option.badge !== undefined && (
                    <Box
                      background={isSelected ? 'primary' : 'surfaceSecondary'}
                      paddingHorizontal="xs"
                      borderRadius="full"
                      minWidth={Size.sm}
                      alignItems="center"
                      justifyContent="center"
                    >
                      <AppText
                        variant="caption"
                        weight="bold"
                        style={{
                          color: isSelected ? theme.onPrimary : theme.textSecondary,
                          fontSize: 10,
                        }}
                      >
                        {option.badge}
                      </AppText>
                    </Box>
                  )}
                </Box>
              </PressScaleTouchable>
            );
          })}
          {pageProgress ? (
            <PageProgressIndicator
              pageProgress={pageProgress}
              stops={progressStops}
              color={theme.primary}
              testID={testID ? `${testID}-indicator` : 'tab-indicator'}
            />
          ) : selectedLayout ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.indicator,
                {
                  backgroundColor: theme.primary,
                  width: indicatorWidth,
                  transform: [{ translateX: indicatorX }],
                },
              ]}
              testID={testID ? `${testID}-indicator` : 'tab-indicator'}
            />
          ) : null}
        </View>
      </ScrollView>
    </Box>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing.lg,
    flexGrow: 1,
  },
  track: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: -1, // Overlap with container border
    minHeight: Size.touchTarget,
  },
  tab: {
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  indicator: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: BorderWidth.medium,
  },
});

export const AppTabs = memo(AppTabsComponent) as <T extends string | number>(
  props: AppTabsProps<T>,
) => React.ReactElement;
