import { AppConfig } from '@/src/constants';
import { WorkplaceBoundScreen } from '@/src/navigation/WorkplaceBoundScreen';
import { render, screen } from '@/src/testing/render';
import { Text } from 'react-native';
import { asWorkplaceId } from '@/src/types/ids';

let mockWorkplaceId = asWorkplaceId('home');
let mockRouteWorkplaceId: string | undefined = 'home';

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useOptionalWorkplace: () => ({
    workplaceId: mockWorkplaceId,
    activeWorkplace: { id: mockWorkplaceId, name: 'Home' },
  }),
}));

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ workplaceId: mockRouteWorkplaceId }),
}));

jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: { back: jest.fn() },
}));

describe('WorkplaceBoundScreen', () => {
  beforeEach(() => {
    mockWorkplaceId = asWorkplaceId('home');
    mockRouteWorkplaceId = 'home';
  });

  it('keeps the draft mounted and blocks interaction when the workplace changes', () => {
    const { rerender } = render(
      <WorkplaceBoundScreen>
        <Text>Draft form</Text>
      </WorkplaceBoundScreen>,
    );
    const mismatchMessage = AppConfig.strings.navigation.workplaceBound.message;
    expect(screen.getByText('Draft form')).toBeTruthy();
    expect(screen.queryByText(mismatchMessage)).toBeNull();

    mockWorkplaceId = asWorkplaceId('other');
    rerender(
      <WorkplaceBoundScreen>
        <Text>Draft form</Text>
      </WorkplaceBoundScreen>,
    );
    // accessibilityViewIsModal hides siblings from the default query set.
    expect(screen.getByText('Draft form', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText(mismatchMessage)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: AppConfig.strings.navigation.workplaceBound.closeDraft }),
    ).toBeTruthy();
  });
});
