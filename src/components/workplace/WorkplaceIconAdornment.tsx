import { AppIcon, Icon } from '@/src/components/core';
import { Size, Spacing } from '@/src/constants';
import { Box } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import type { IconName } from '@/src/types/domainIcons';

const geometry = {
  large: { iconSize: 48, badgeIconSize: 14, badgeOffset: 4 },
  compact: { iconSize: Size.xl, badgeIconSize: Size.xs, badgeOffset: Spacing.xs },
} as const;

export function WorkplaceIconAdornment({
  icon,
  size,
}: {
  icon: IconName;
  size: keyof typeof geometry;
}) {
  const { theme } = useTheme();
  const { iconSize, badgeIconSize, badgeOffset } = geometry[size];

  return (
    <>
      <AppIcon name={icon} size={iconSize} color={theme.primary} />
      <Box
        position="absolute"
        bottom={-badgeOffset}
        right={-badgeOffset}
        background="primary"
        borderRadius="full"
        padding="xs"
      >
        <AppIcon name={Icon.Edit} size={badgeIconSize} color={theme.surface} />
      </Box>
    </>
  );
}
