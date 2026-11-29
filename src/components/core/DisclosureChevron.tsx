import { Size } from '@/src/constants/design-tokens';
import { Icon, type IconName } from '@/src/types/domainIcons';
import { AppIcon } from './AppIcon';

const icons = {
  vertical: { expanded: Icon.ChevronUp, collapsed: Icon.ChevronDown },
  list: { expanded: Icon.ChevronDown, collapsed: Icon.ChevronRight },
} as const;

export function disclosureChevronIcon(
  expanded: boolean,
  direction: keyof typeof icons,
  collapsedIcon?: IconName,
) {
  if (!expanded && collapsedIcon) return collapsedIcon;
  return icons[direction][expanded ? 'expanded' : 'collapsed'];
}

export function DisclosureChevron({
  expanded,
  direction = 'vertical',
  size = Size.iconXs,
  color = 'textSecondary',
  collapsedIcon,
}: {
  expanded: boolean;
  direction?: keyof typeof icons;
  size?: number;
  color?: string;
  collapsedIcon?: IconName;
}) {
  return (
    <AppIcon
      name={disclosureChevronIcon(expanded, direction, collapsedIcon)}
      size={size}
      color={color}
    />
  );
}
