import { AppIcon } from '@/src/components/core';
import { AppearanceEditBadge } from '@/src/components/shared/AppearanceEditBadge';
import { Size } from '@/src/constants';
import { useTheme } from '@/src/hooks/use-theme';
import type { IconName } from '@/src/types/domainIcons';

const geometry = {
  large: { icon: 48, badgeSize: 'md' as const },
  compact: { icon: Size.xl, badgeSize: 'sm' as const },
} as const;

export function WorkplaceIconAdornment({
  icon,
  size,
}: {
  icon: IconName;
  size: keyof typeof geometry;
}) {
  const { theme } = useTheme();
  const dimensions = geometry[size];

  return (
    <>
      <AppIcon name={icon} size={dimensions.icon} color={theme.primary} />
      <AppearanceEditBadge variant="solid" size={dimensions.badgeSize} />
    </>
  );
}
