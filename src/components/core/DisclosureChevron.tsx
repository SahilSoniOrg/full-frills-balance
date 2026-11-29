import { Size } from '@/src/constants/design-tokens';
import { Icon } from '@/src/types/domainIcons';
import { AppIcon } from './AppIcon';

const icons = {
  vertical: { expanded: Icon.ChevronUp, collapsed: Icon.ChevronDown },
  list: { expanded: Icon.ChevronDown, collapsed: Icon.ChevronRight },
} as const;

export function disclosureChevronIcon(expanded: boolean, direction: keyof typeof icons) {
  return icons[direction][expanded ? 'expanded' : 'collapsed'];
}

export function DisclosureChevron({
  expanded,
  direction = 'vertical',
  size = Size.iconXs,
  color = 'textSecondary',
}: {
  expanded: boolean;
  direction?: keyof typeof icons;
  size?: number;
  color?: string;
}) {
  return <AppIcon name={disclosureChevronIcon(expanded, direction)} size={size} color={color} />;
}
