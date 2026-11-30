import { AppText, PressScaleTouchable } from '@/src/components/core';
import { DisclosureChevron } from '@/src/components/core/DisclosureChevron';
import { Size, Spacing, Typography } from '@/src/constants';
import { Box, Inline, Stack } from '@/src/design-system';
import type { ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

export type ListSectionHeaderProps = {
  title: string;
  size?: 'sm' | 'lg';
  subtitle?: string;
  status?: ReactNode;
  leading?: ReactNode;
  amount?: ReactNode;
  /** Independent control beside the section heading, such as a create button. */
  trailing?: ReactNode;
  expanded?: boolean;
  onToggle?: () => void;
  onLongPress?: () => void;
  delayLongPress?: number;
  hideChevron?: boolean;
  pressFeedback?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function ListSectionHeader({
  title,
  size = 'lg',
  subtitle,
  status,
  leading,
  amount,
  trailing,
  expanded = true,
  onToggle,
  onLongPress,
  delayLongPress,
  hideChevron = false,
  pressFeedback = true,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
}: ListSectionHeaderProps) {
  const isLarge = size === 'lg';
  const showChevron = onToggle != null && !hideChevron;
  const contentStyle = trailing == null ? style : undefined;
  // Let VoiceOver read the rendered amount when the caller supplies no explicit label.
  const resolvedLabel =
    accessibilityLabel ??
    (amount == null ? [title, subtitle].filter(Boolean).join(', ') : undefined);

  const content = (
    <Inline align="center" gap="md">
      <Inline align="center" gap="sm" flex={1} minWidth={0}>
        {leading}
        <Stack flex={1} minWidth={0}>
          <AppText
            variant={isLarge ? 'subheading' : 'caption'}
            color="secondary"
            weight={isLarge ? 'bold' : 'semibold'}
            style={!isLarge && styles.smallTitle}
          >
            {title}
          </AppText>
          {subtitle != null || status != null ? (
            <Inline align="center" gap="sm" marginTop={Spacing.xs / 2}>
              {subtitle != null ? (
                <AppText variant="caption" color="secondary" style={styles.subtitle}>
                  {subtitle}
                </AppText>
              ) : null}
              {status}
            </Inline>
          ) : null}
        </Stack>
      </Inline>
      {amount != null || showChevron ? (
        <Inline align="center" gap="md" flexShrink={0}>
          {amount}
          {showChevron ? (
            <DisclosureChevron
              expanded={expanded}
              direction="list"
              size={isLarge ? Size.iconSm : Size.xs}
            />
          ) : null}
        </Inline>
      ) : null}
    </Inline>
  );

  return (
    <Inline align="center" gap="md" style={trailing != null ? style : undefined}>
      {onToggle || onLongPress ? (
        <PressScaleTouchable
          onPress={onToggle}
          onLongPress={onLongPress}
          delayLongPress={delayLongPress}
          pressScale={pressFeedback ? undefined : 'none'}
          activeOpacity={pressFeedback ? undefined : 1}
          accessibilityRole="button"
          accessibilityState={onToggle ? { expanded } : undefined}
          accessibilityLabel={resolvedLabel}
          accessibilityHint={accessibilityHint}
          testID={testID}
          style={[styles.pressable, contentStyle]}
        >
          {content}
        </PressScaleTouchable>
      ) : (
        <Box
          flex={1}
          minWidth={0}
          justifyContent="center"
          accessible
          accessibilityRole="header"
          accessibilityLabel={resolvedLabel}
          testID={testID}
          style={contentStyle}
        >
          {content}
        </Box>
      )}
      {trailing}
    </Inline>
  );
}

const styles = StyleSheet.create({
  pressable: {
    flex: 1,
    minWidth: 0,
    minHeight: Size.touchTarget,
    justifyContent: 'center',
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
  },
  smallTitle: {
    letterSpacing: Typography.letterSpacing.wide,
  },
  subtitle: {
    flexShrink: 1,
    marginTop: Spacing.xs / 2,
  },
});
