import { Icon } from '@/src/types/domainIcons';
import { AppInput } from '@/src/components/core/AppInput';
import { ThemeOverride } from '@/src/contexts/ThemeContext';
import { fireEvent, render, screen } from '@/src/testing/render';
import { StyleSheet } from 'react-native';

jest.mock('@/src/components/core/AppIcon', () => ({
  AppIcon: () => null,
}));

describe('AppInput', () => {
  it('renders label and placeholder', () => {
    render(<AppInput label="Username" placeholder="Enter username" />);
    expect(screen.getByText('Username')).toBeTruthy();
    expect(screen.getByPlaceholderText('Enter username')).toBeTruthy();
  });

  it('handles text input', () => {
    const onChangeText = jest.fn();
    render(<AppInput placeholder="Type here" onChangeText={onChangeText} />);

    const input = screen.getByPlaceholderText('Type here');
    fireEvent.changeText(input, 'New Text');

    expect(onChangeText).toHaveBeenCalledWith('New Text');
  });

  it('displays error message', () => {
    render(<AppInput label="Field" error="Invalid input" />);
    expect(screen.getByText('Invalid input')).toBeTruthy();
  });

  it('does not leak wrapper props to the native TextInput', () => {
    render(
      <AppInput
        label="Search"
        error="Required"
        variant="minimal"
        leftIcon={Icon.Search}
        marginTop="md"
        inputStyle={{ fontSize: 20 }}
        placeholder="Find"
      />,
    );

    const input = screen.getByPlaceholderText('Find');

    expect(input.props.label).toBeUndefined();
    expect(input.props.error).toBeUndefined();
    expect(input.props.variant).toBeUndefined();
    expect(input.props.leftIcon).toBeUndefined();
    expect(input.props.inputStyle).toBeUndefined();
    expect(StyleSheet.flatten(input.props.style).fontSize).toBe(20);
  });

  it('keeps multiline text aligned to the top', () => {
    render(<AppInput multiline placeholder="Notes" />);

    const input = screen.getByPlaceholderText('Notes');
    const flattenedStyle = StyleSheet.flatten(input.props.style);

    expect(flattenedStyle.textAlignVertical).toBe('top');
  });

  it.each(['light', 'dark'] as const)(
    'sets keyboardAppearance to %s from the resolved theme mode',
    mode => {
      render(
        <ThemeOverride mode={mode}>
          <AppInput placeholder={`Field ${mode}`} />
        </ThemeOverride>,
      );

      expect(screen.getByPlaceholderText(`Field ${mode}`).props.keyboardAppearance).toBe(mode);
    },
  );
});
