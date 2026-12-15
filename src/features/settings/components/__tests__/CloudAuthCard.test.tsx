import { fireEvent } from '@testing-library/react-native';
import { render } from '@/src/testing/render';
import { CloudAuthCard, type CloudAuthCardProps } from '@/src/components/settings/CloudAuthCard';

function props(overrides: Partial<CloudAuthCardProps> = {}): CloudAuthCardProps {
  return {
    authMode: 'signIn',
    setAuthMode: jest.fn(),
    email: 'a@example.com',
    setEmail: jest.fn(),
    password: 'password',
    setPassword: jest.fn(),
    showPassword: false,
    toggleShowPassword: jest.fn(),
    emailError: null,
    passwordError: null,
    profileName: '',
    setProfileName: jest.fn(),
    profileError: null,
    confirmationPending: false,
    isAuthSubmitting: false,
    isResettingPassword: false,
    submitAuth: jest.fn(),
    submitOAuth: jest.fn(),
    requestPasswordReset: jest.fn(),
    ...overrides,
  };
}

test('offers round accessible provider buttons and a collapsed email form', () => {
  const input = props();
  const screen = render(<CloudAuthCard {...input} />);
  const apple = screen.getByTestId('cloud-auth-apple');
  const google = screen.getByTestId('cloud-auth-google');
  expect(apple.props.accessibilityLabel).toBe('Continue with Apple');
  expect(google.props.accessibilityLabel).toBe('Continue with Google');
  expect(apple.props.style.borderRadius).toBeGreaterThan(apple.props.style.height / 2);
  expect(google.props.style.borderRadius).toBeGreaterThan(google.props.style.height / 2);
  expect(screen.queryByTestId('cloud-auth-submit')).toBeNull();
  fireEvent.press(apple);
  fireEvent.press(google);
  expect(input.submitOAuth).toHaveBeenCalledWith('apple');
  expect(input.submitOAuth).toHaveBeenCalledWith('google');
  fireEvent.press(screen.getByTestId('cloud-auth-email-toggle'));
  fireEvent.press(screen.getByTestId('cloud-auth-submit'));
  expect(input.submitAuth).toHaveBeenCalledTimes(1);
});

test.each([
  { confirmationPending: true },
  { emailError: 'invalid' },
  { passwordError: 'invalid' },
  { profileError: 'invalid' },
  { initialEmailExpanded: true },
])('expands the email form when needed %#', overrides => {
  const screen = render(<CloudAuthCard {...props(overrides)} />);
  expect(screen.getByTestId('cloud-auth-email-input')).toBeTruthy();
});
