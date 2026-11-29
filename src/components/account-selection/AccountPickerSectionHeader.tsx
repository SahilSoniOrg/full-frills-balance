import { ColoredDot } from '@/src/components/core/ColoredDot';
import {
  ListSectionHeader,
  type ListSectionHeaderProps,
} from '@/src/components/shared/ListSectionHeader';
import { getSectionColor, type AccountSection } from '@/src/design-system/accountPresentation';
import { useTheme } from '@/src/hooks/use-theme';

type AccountPickerSectionHeaderProps = Pick<
  Extract<ListSectionHeaderProps, { variant?: 'standard' }>,
  'actions' | 'showChevron' | 'style' | 'accessibilityLabel'
> & {
  section: Pick<AccountSection, 'key' | 'title' | 'type'>;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
};

export function AccountPickerSectionHeader({
  section,
  count,
  collapsed,
  onToggle,
  accessibilityLabel = `${section.title}, ${count} accounts`,
  ...presentation
}: AccountPickerSectionHeaderProps) {
  const { theme } = useTheme();
  const dotColor =
    section.key === 'people'
      ? theme.transfer
      : getSectionColor(section.type ?? section.title, theme);

  return (
    <ListSectionHeader
      {...presentation}
      title={section.title}
      count={count}
      expanded={!collapsed}
      onToggle={onToggle}
      leading={<ColoredDot color={dotColor} rounded={false} />}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={collapsed ? 'Expand section' : 'Collapse section'}
    />
  );
}
