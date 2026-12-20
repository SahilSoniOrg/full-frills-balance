import { ListRow, type ListRowProps } from '@/src/components/core';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import { triggerPressHaptic } from '@/src/design-system/haptics';

type AppearanceOptionRowProps = Pick<
  ListRowProps,
  'leading' | 'title' | 'subtitle' | 'testID' | 'accessibilityLabel'
> & {
  selected: boolean;
  onSelect: () => void;
};

export function AppearanceOptionRow({ selected, onSelect, ...props }: AppearanceOptionRowProps) {
  return (
    <ListRow
      {...props}
      wrap
      background={selected ? 'primaryLight' : 'surface'}
      accessibilityState={{ selected }}
      trailing={<SelectionIndicator selected={selected} />}
      onPress={() => {
        triggerPressHaptic('selection');
        onSelect();
      }}
    />
  );
}
