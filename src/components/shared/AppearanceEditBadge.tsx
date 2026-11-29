import { AppIcon } from '@/src/components/core/AppIcon';
import { Size, Spacing } from '@/src/constants';
import { Box } from '@/src/design-system';
import { Icon } from '@/src/types/domainIcons';

const geometry = {
  ring: {
    sm: {
      icon: Size.xxs,
      diameter: Size.iconSm,
      offset: Spacing.xs,
      color: 'textSecondary' as const,
    },
    md: { icon: Size.xs, diameter: Size.iconMd, offset: 2, color: 'primary' as const },
  },
  solid: {
    sm: { icon: Size.xs, offset: Spacing.xs },
    md: { icon: 14, offset: Spacing.xs },
  },
} as const;

export type AppearanceEditBadgeVariant = keyof typeof geometry;
export type AppearanceEditBadgeSize = 'sm' | 'md';

export function AppearanceEditBadge({
  variant,
  size,
}: {
  variant: AppearanceEditBadgeVariant;
  size: AppearanceEditBadgeSize;
}) {
  const dimensions = geometry[variant][size];
  const isRing = 'diameter' in dimensions;
  return (
    <Box
      position="absolute"
      bottom={-dimensions.offset}
      right={-dimensions.offset}
      width={isRing ? dimensions.diameter : undefined}
      height={isRing ? dimensions.diameter : undefined}
      background={isRing ? 'surface' : 'primary'}
      borderColor={isRing ? 'border' : undefined}
      borderWidth={isRing ? 1 : undefined}
      borderRadius="full"
      padding={isRing ? undefined : 'xs'}
      alignItems="center"
      justifyContent="center"
    >
      <AppIcon
        name={Icon.Edit}
        size={dimensions.icon}
        color={isRing ? dimensions.color : 'surface'}
      />
    </Box>
  );
}
