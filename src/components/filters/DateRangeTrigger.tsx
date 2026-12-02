import { Icon, AppIcon, AppText, PressScaleTouchable } from '@/src/components/core';
import { getElevationStyle, Opacity, Shape, Size, Spacing, Typography } from '@/src/constants';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { useTheme } from '@/src/hooks/use-theme';
import { DateRange } from '@/src/domain/calendar/dateRanges';
import { formatDate, formatShortDate } from '@/src/utils/dateFormatting';
import { useMemo } from 'react';
import { Keyboard, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

interface DateRangeTriggerProps {
  range?: DateRange | null;
  label?: string;
  onPress: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  style?: StyleProp<ViewStyle>;
  showNavigationArrows?: boolean;
  fullWidth?: boolean;
}

export function DateRangeTrigger({
  range = null,
  label,
  onPress,
  onPrevious,
  onNext,
  style,
  showNavigationArrows = true,
  fullWidth = false,
}: DateRangeTriggerProps) {
  const { theme, fonts } = useTheme();
  const { copyTone } = useCopyTone();
  const strings = getCopyCatalog(copyTone).ui;
  const showNavigation = !!(onPrevious && onNext) && showNavigationArrows;

  const displayText = useMemo(() => {
    if (label) return label;
    if (!range) return strings.common.allTime;

    const start = new Date(range.startDate);
    const end = new Date(range.endDate);

    if (start.toDateString() === end.toDateString()) {
      return formatDate(start);
    }

    if (range.label) return range.label;

    return `${formatShortDate(start)} - ${formatShortDate(end)}`;
  }, [label, range, strings]);

  return (
    <View style={[styles.wrapper, style]}>
      {showNavigation ? (
        <PressScaleTouchable
          onPress={() => {
            Keyboard.dismiss();
            onPrevious?.();
          }}
          style={[
            styles.navButton,
            { backgroundColor: theme.surface },
            getElevationStyle(theme, 'sm'),
          ]}
          activeOpacity={Opacity.heavy}
          accessibilityRole="button"
          accessibilityLabel={strings.common.period.previousButton}
        >
          <AppIcon name={Icon.ChevronLeft} size={Size.sm} color={theme.textSecondary} />
        </PressScaleTouchable>
      ) : null}

      <PressScaleTouchable
        style={[
          styles.container,
          { backgroundColor: theme.surface },
          getElevationStyle(theme, 'sm'),
          fullWidth && { flex: 1, justifyContent: 'center' },
        ]}
        onPress={() => {
          Keyboard.dismiss();
          onPress();
        }}
        activeOpacity={Opacity.heavy}
        accessibilityRole="button"
        accessibilityLabel={displayText}
      >
        <AppIcon name={Icon.Calendar} size={Size.sm} color={theme.primary} />
        <AppText
          variant="body"
          style={[styles.text, { flexShrink: 1, fontFamily: fonts.medium }]}
          numberOfLines={1}
        >
          {displayText}
        </AppText>
        <AppIcon name={Icon.ChevronDown} size={Size.xs} color={theme.textSecondary} />
      </PressScaleTouchable>

      {showNavigation ? (
        <PressScaleTouchable
          onPress={() => {
            Keyboard.dismiss();
            onNext?.();
          }}
          style={[
            styles.navButton,
            { backgroundColor: theme.surface },
            getElevationStyle(theme, 'sm'),
          ]}
          activeOpacity={Opacity.heavy}
          accessibilityRole="button"
          accessibilityLabel={strings.common.period.nextButton}
        >
          <AppIcon name={Icon.ChevronRight} size={Size.sm} color={theme.textSecondary} />
        </PressScaleTouchable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  navButton: {
    width: Size.touchTarget,
    height: Size.touchTarget,
    borderRadius: Shape.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: Size.touchTarget,
    paddingHorizontal: Spacing.md,
    borderRadius: Shape.radius.full,
    gap: Spacing.sm,
  },
  text: {
    fontSize: Typography.sizes.sm,
    marginHorizontal: Spacing.xs,
  },
});
