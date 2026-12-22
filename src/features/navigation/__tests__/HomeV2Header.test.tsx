import {
  PersistentTabChromeProvider,
  PersistentTabLeaf,
  usePublishTabChrome,
} from '@/src/components/layout/PersistentTabChrome';
import type { TabScreenChrome } from '@/src/components/layout/screenChrome';
import { HomeV2Header } from '@/src/features/navigation/HomeV2Header';
import { getSelectionState } from '@/src/hooks/selectionState';
import { fireEvent, render, screen } from '@/src/testing/render';
import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({
    workplaceId: 'home',
    activeWorkplace: { id: 'home', name: 'Home', icon: 'briefcase' },
  }),
}));

jest.mock('@/src/navigation/primaryNavigation', () => ({
  PRIMARY_NAVIGATION_TRIGGER_SIZE: 40,
  useHasMultipleWorkplaces: () => false,
  usePrimaryNavigation: () => ({
    openDrawer: jest.fn(),
    userName: 'Test',
    selectionModeActive: false,
  }),
}));

jest.mock('@/src/navigation/PrimaryNavigationHeader', () => ({
  PrimaryNavigationHeader: () => null,
}));

jest.mock('@/src/features/navigation/HomeV2PagePicker', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const { View: RNView } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    HomeV2PagePicker: ({
      disabled,
      children,
    }: {
      disabled?: boolean;
      children?: React.ReactNode;
    }) =>
      createElement(
        RNView,
        { testID: 'home-v2-page-picker', accessibilityState: { disabled } },
        children,
      ),
  };
});

function Publisher({ chrome }: { chrome: TabScreenChrome }) {
  usePublishTabChrome(chrome);
  return null;
}

function Harness({
  selectionActive,
  activeRouteName = 'index',
  onNavigate = jest.fn(),
  isTransitioning = false,
  isSearchActive = false,
}: {
  selectionActive: boolean;
  activeRouteName?: string;
  onNavigate?: jest.Mock;
  isTransitioning?: boolean;
  isSearchActive?: boolean;
}) {
  const pageProgress = useSharedValue(0);
  const chrome: TabScreenChrome = {
    kind: 'tab',
    screenTitle: 'Dashboard',
    isSearchActive,
    headerActions: <View testID="active-header-action" />,
    selection: selectionActive
      ? {
          state: getSelectionState(new Set(['1']), ['1']),
          itemTypeLabel: 'transaction',
          exitSelectionMode: jest.fn(),
          selectAll: jest.fn(),
          clearItems: jest.fn(),
        }
      : undefined,
  };
  return (
    <PersistentTabChromeProvider>
      <PersistentTabLeaf routeName={activeRouteName}>
        <Publisher chrome={chrome} />
      </PersistentTabLeaf>
      <HomeV2Header
        activeRouteName={activeRouteName}
        pageProgress={pageProgress}
        onNavigate={onNavigate}
        isTransitioning={isTransitioning}
        covered={selectionActive}
      />
    </PersistentTabChromeProvider>
  );
}

function findActionLayer(node: ReturnType<typeof screen.getByTestId>) {
  let current = node.parent;
  while (current && current.props.testID !== 'home-v2-header') {
    if (current.props.pointerEvents !== undefined) return current;
    current = current.parent;
  }
  return null;
}

describe('HomeV2Header selection coverage', () => {
  it('disables header action pointer events and page picker while covered by selection chrome', () => {
    const { rerender } = render(<Harness selectionActive={false} />);

    const activeActionLayer = findActionLayer(screen.getByTestId('active-header-action'));
    expect(activeActionLayer?.props.pointerEvents).toBe('auto');
    expect(screen.getByTestId('home-v2-page-picker').props.accessibilityState.disabled).toBe(false);

    rerender(<Harness selectionActive />);

    const coveredToolbar = screen.getByTestId('home-v2-header', { includeHiddenElements: true });
    expect(coveredToolbar.props.pointerEvents).toBe('none');
    const coveredActionLayer = findActionLayer(
      screen.getByTestId('active-header-action', { includeHiddenElements: true }),
    );
    expect(coveredActionLayer?.props.pointerEvents).toBe('none');
    expect(coveredActionLayer?.props.accessibilityElementsHidden).toBe(true);
    expect(coveredActionLayer?.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(
      screen.getByTestId('home-v2-page-picker', { includeHiddenElements: true }).props
        .accessibilityState.disabled,
    ).toBe(true);
  });
});

describe('HomeV2Header sibling page choices', () => {
  it('shows Accounts, Categories, and People as labeled tabs and navigates on press', () => {
    const onNavigate = jest.fn();
    render(<Harness selectionActive={false} activeRouteName="accounts" onNavigate={onNavigate} />);

    expect(screen.getByTestId('home-v2-sibling-tabs')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Accounts' }).props.accessibilityState.selected).toBe(
      true,
    );
    expect(screen.getByRole('tab', { name: 'Categories' }).props.accessibilityState.selected).toBe(
      false,
    );
    expect(screen.getByRole('tab', { name: 'People' }).props.accessibilityState.selected).toBe(
      false,
    );

    fireEvent.press(screen.getByRole('tab', { name: 'People' }));
    expect(onNavigate).toHaveBeenCalledWith('people');
  });

  it('shows Budgets and Planned Payments as labeled tabs for Plans', () => {
    const onNavigate = jest.fn();
    render(
      <Harness selectionActive={false} activeRouteName="commitments" onNavigate={onNavigate} />,
    );

    expect(screen.getByRole('tab', { name: 'Budgets' }).props.accessibilityState.selected).toBe(
      true,
    );
    expect(
      screen.getByRole('tab', { name: 'Planned Payments' }).props.accessibilityState.selected,
    ).toBe(false);

    fireEvent.press(screen.getByRole('tab', { name: 'Planned Payments' }));
    expect(onNavigate).toHaveBeenCalledWith('planned-payments');
  });

  it.each(['index', 'activity'])('omits sibling tabs on single-page group %s', routeName => {
    render(<Harness selectionActive={false} activeRouteName={routeName} />);
    expect(screen.queryByTestId('home-v2-sibling-tabs')).toBeNull();
  });

  it('hides sibling tabs while header search is active', () => {
    render(<Harness selectionActive={false} activeRouteName="accounts" isSearchActive />);
    expect(screen.queryByTestId('home-v2-sibling-tabs')).toBeNull();
  });

  it('ignores sibling tab presses while transitioning or covered', () => {
    const onNavigate = jest.fn();
    const { rerender } = render(
      <Harness
        selectionActive={false}
        activeRouteName="accounts"
        onNavigate={onNavigate}
        isTransitioning
      />,
    );
    fireEvent.press(screen.getByRole('tab', { name: 'People' }));
    expect(onNavigate).not.toHaveBeenCalled();

    rerender(<Harness selectionActive activeRouteName="accounts" onNavigate={onNavigate} />);
    expect(screen.queryByTestId('home-v2-sibling-tabs')).toBeNull();
    expect(
      screen.getByTestId('home-v2-sibling-tabs', { includeHiddenElements: true }),
    ).toBeTruthy();
  });
});
