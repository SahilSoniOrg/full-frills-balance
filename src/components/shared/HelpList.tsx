import { AppCard, AppText } from '@/src/components/core';
import { Box, Inline, Stack } from '@/src/design-system';

export function HelpList({ items }: { items: readonly string[] }) {
  return (
    <AppCard variant="secondary" padding="md">
      <Stack gap="sm">
        {items.map((item, index) => (
          <Inline key={index} gap="sm" alignItems="flex-start">
            <AppText variant="bodySmall" color="primary" accessible={false}>
              •
            </AppText>
            <Box flex={1}>
              <AppText variant="bodySmall">{item}</AppText>
            </Box>
          </Inline>
        ))}
      </Stack>
    </AppCard>
  );
}
