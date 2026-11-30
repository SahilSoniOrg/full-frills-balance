import { DisclosureChevron } from '@/src/components/core/DisclosureChevron';
import { ListSectionHeader } from '@/src/components/shared/ListSectionHeader';
import { fireEvent, render, screen } from '@/src/testing/render';
import { Text } from 'react-native';

describe('ListSectionHeader', () => {
  it('renders title, subtitle, and amount as one disclosure button', () => {
    const onToggle = jest.fn();
    render(
      <ListSectionHeader
        title="Income Categories"
        subtitle="1 category"
        expanded
        onToggle={onToggle}
        amount={<Text>₹0</Text>}
        testID="section-control"
      />,
    );

    expect(screen.getByText('Income Categories')).toBeTruthy();
    expect(screen.getByText('1 category')).toBeTruthy();
    expect(screen.getByText('₹0')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { expanded: true }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('renders a static people-style header without a chevron', () => {
    render(<ListSectionHeader title="People" subtitle="3 people" />);

    expect(screen.getByRole('header', { name: 'People, 3 people' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the trailing action separate from the disclosure button', () => {
    const onCreate = jest.fn();
    const onToggle = jest.fn();
    render(
      <ListSectionHeader
        title="Assets"
        subtitle="2 accounts"
        expanded
        onToggle={onToggle}
        leading={<Text testID="section-dot">•</Text>}
        trailing={
          <Text testID="create-action" onPress={onCreate}>
            +
          </Text>
        }
      />,
    );

    expect(screen.getByTestId('section-dot')).toBeTruthy();
    fireEvent.press(screen.getByTestId('create-action'));
    expect(onCreate).toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('keeps long-press when onToggle is omitted', () => {
    const onLongPress = jest.fn();
    render(
      <ListSectionHeader
        title="Assets"
        subtitle="0 accounts"
        onLongPress={onLongPress}
        testID="section"
      />,
    );

    fireEvent(screen.getByTestId('section'), 'longPress');
    expect(onLongPress).toHaveBeenCalled();
    expect(screen.getByTestId('section').props.accessibilityState?.expanded).toBeUndefined();
  });

  it('does not force an accessibilityLabel when amount is present', () => {
    render(
      <ListSectionHeader
        title="Income Categories"
        subtitle="1 category"
        expanded
        onToggle={jest.fn()}
        amount={<Text>₹0</Text>}
        testID="section-control"
      />,
    );

    expect(screen.getByTestId('section-control').props.accessibilityLabel).toBeUndefined();
    expect(screen.getByText('₹0')).toBeTruthy();
  });

  it('can hide the chevron while keeping the heading tappable', () => {
    const onToggle = jest.fn();
    const { UNSAFE_queryByType } = render(
      <ListSectionHeader title="People" onToggle={onToggle} hideChevron />,
    );

    expect(UNSAFE_queryByType(DisclosureChevron)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'People' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
