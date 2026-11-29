import { AppIcon } from '@/src/components/core/AppIcon';
import { Size, Spacing } from '@/src/constants';
import { Box } from '@/src/design-system';
import { Icon } from '@/src/types/domainIcons';

const geometry = {
  account: { icon: Size.xxs, diameter: Size.iconSm, offset: Spacing.xs },
  person: { icon: Size.xs, diameter: Size.iconMd, offset: 2 },
  compact: { icon: Size.xs, offset: Spacing.xs },
  large: { icon: 14, offset: Spacing.xs },
} as const;

export function AppearanceEditBadge({ size }: { size: keyof typeof geometry }) {
  const dimensions = geometry[size];
  const diameter = 'diameter' in dimensions ? dimensions.diameter : undefined;
  return (
    <Box
      position="absolute"
      bottom={-dimensions.offset}
      right={-dimensions.offset}
      width={diameter}
      height={diameter}
      background={diameter ? 'surface' : 'primary'}
      borderColor={diameter ? 'border' : undefined}
      borderWidth={diameter ? 1 : undefined}
      borderRadius="full"
      padding={diameter ? undefined : 'xs'}
      alignItems="center"
      justifyContent="center"
    >
      <AppIcon
        name={Icon.Edit}
        size={dimensions.icon}
        color={size === 'account' ? 'textSecondary' : diameter ? 'primary' : 'surface'}
      />
    </Box>
  );
}
