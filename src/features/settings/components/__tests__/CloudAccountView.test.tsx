import { fireEvent } from '@testing-library/react-native';
import { CloudAccountView } from '../CloudAccountView';
import { render } from '@/src/testing/render';
import { asWorkplaceId } from '@/src/types/ids';
import type { CloudUserId, DeviceEnrollmentId } from '@/src/services/sync';
import type { CloudAccountViewModel } from '../../hooks/useCloudAccountViewModel';

function makeVm(overrides: Partial<CloudAccountViewModel> = {}): CloudAccountViewModel {
  return {
    configured: true,
    email: 'a@example.test',
    password: 'password',
    setEmail: jest.fn(),
    setPassword: jest.fn(),
    session: null,
    enrollment: null,
    workplaces: [],
    loading: false,
    error: null,
    notice: null,
    retry: jest.fn(),
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    ...overrides,
  };
}

test('offers email authentication without exposing workplace actions', () => {
  const vm = makeVm();
  const screen = render(<CloudAccountView vm={vm} />);
  fireEvent.press(screen.getByText('Sign In'));
  expect(vm.signIn).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Sign Up')).toBeTruthy();
  expect(screen.queryByText('Publish')).toBeNull();
});

test('shows signed-in identity, enrolled device, and owned workplaces', () => {
  const vm = makeVm({
    session: { user: { email: 'owner@example.test' } } as CloudAccountViewModel['session'],
    enrollment: {
      userId: '11111111-1111-4111-8111-111111111111' as CloudUserId,
      deviceId: '22222222-2222-4222-8222-222222222222' as DeviceEnrollmentId,
      installationKey: '33333333-3333-4333-8333-333333333333',
      platform: 'ios',
      enrolledAt: '2026-12-01T00:00:00Z',
      isNew: false,
    },
    workplaces: [
      {
        workplaceId: asWorkplaceId('44444444-4444-4444-8444-444444444444'),
        name: 'Personal',
        icon: 'briefcase',
        defaultCurrencyCode: 'INR',
        updatedAt: 1796295000000,
        currentCheckpoint: 1,
        publishedAt: 1796295000000,
      },
    ],
  });
  const screen = render(<CloudAccountView vm={vm} />);
  expect(screen.getByText('owner@example.test')).toBeTruthy();
  expect(screen.getByText(/11111111-1111-4111-8111-111111111111/)).toBeTruthy();
  expect(screen.getByText(/22222222-2222-4222-8222-222222222222/)).toBeTruthy();
  expect(screen.getByText('Personal')).toBeTruthy();
  expect(screen.getByText('INR')).toBeTruthy();
});

test('shows unconfigured state cleanly when Supabase is not configured', () => {
  const screen = render(<CloudAccountView vm={makeVm({ configured: false })} />);
  expect(screen.getByText('Cloud account is not configured for this build.')).toBeTruthy();
  expect(screen.queryByText('Sign In')).toBeNull();
});

test('shows confirmation notice banner when provided', () => {
  const screen = render(
    <CloudAccountView
      vm={makeVm({ notice: 'Check your email to confirm your account before signing in.' })}
    />,
  );
  expect(
    screen.getByText('Check your email to confirm your account before signing in.'),
  ).toBeTruthy();
});
