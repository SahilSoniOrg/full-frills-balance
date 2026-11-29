import { AppText } from '@/src/components/core';
import { Box, Stack } from '@/src/design-system';
import React from 'react';
import { StyleProp, ViewStyle } from 'react-native';

interface ScreenSectionHeaderProps {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Screen-level section title (Phase 2.3 heading role). Optional trailing action.
 */
export function ScreenSectionHeader({ title, subtitle, action, style }: ScreenSectionHeaderProps) {
  return (
    <Box
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      gap="md"
      style={style}
    >
      <Stack gap="xs" flex={1}>
        {title ? (
          <AppText variant="subheading" accessibilityRole="header">
            {title}
          </AppText>
        ) : null}
        {subtitle ? (
          <AppText variant="caption" color="secondary">
            {subtitle}
          </AppText>
        ) : null}
      </Stack>
      {action ? <Box flexShrink={0}>{action}</Box> : null}
    </Box>
  );
}
