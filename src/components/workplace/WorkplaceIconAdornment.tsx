import { AppIcon } from '@/src/components/core';
import { AppearanceEditBadge } from '@/src/components/shared/AppearanceEditBadge';
import { Size } from '@/src/constants';
import { useTheme } from '@/src/hooks/use-theme';
import type { IconName } from '@/src/types/domainIcons';

const geometry = {
  large: 48,
  compact: Size.xl,
} as const;

export function WorkplaceIconAdornment({
  icon,
  size,
}: {
  icon: IconName;
  size: keyof typeof geometry;
}) {
  const { theme } = useTheme();

  return (
    <>
      <AppIcon name={icon} size={geometry[size]} color={theme.primary} />
      <AppearanceEditBadge size={size} />
    </>
  );
}
