import * as syncStatus from '@/src/hooks/useSyncStatus';
import { AppConfig } from '@/src/constants';
import { act, fireEvent, render, screen, waitFor } from '@/src/testing/render';
import { NavigationDrawer } from '@/src/features/navigation/NavigationDrawer';
import { NavigationDrawerFrame as WebDrawerFrame } from '../primaryNavigationPresentation.web';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { PrimaryNavigationProvider } from '@/src/navigation/primaryNavigation';
import type { ComponentProps } from 'react';
import { BackHandler, Platform, View } from 'react-native';
import type { Drawer } from 'react-native-drawer-layout';
import { SyncError } from '@/src/services/sync/contracts';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
type DrawerProps = ComponentProps<typeof Drawer>;

let mockDrawerProps: DrawerProps | undefined;
const mockSetWorkplaceId = jest.fn().mockResolvedValue(undefined);
let mockSwitchError: string | null = null;
let mockIsSwitching = false;
let mockCloudConfigured = false;
const mockCloudSession = jest.fn();
const mockCloudList = jest.fn();
const mockLocalList = jest.fn();
const mockCloudDownload = jest.fn();

jest.mock('@/src/services/sync', () => ({
  ...jest.requireActual('@/src/services/sync'),
  isSupabaseConfigured: () => mockCloudConfigured,
  cloudAuthService: {
    getSession: (...args: unknown[]) => mockCloudSession(...args),
    listCloudWorkplaces: (...args: unknown[]) => mockCloudList(...args),
  },
  listLocalWorkplacesWithSyncState: (...args: unknown[]) => mockLocalList(...args),
  workplaceSnapshotSyncService: {
    downloadCloudWorkplace: (...args: unknown[]) => mockCloudDownload(...args),
  },
}));

jest.mock('react-native-drawer-layout', () => {
  const { createElement, Fragment } = jest.requireActual<typeof import('react')>('react');
  return {
    Drawer: (props: DrawerProps) => {
      mockDrawerProps = props;
      return createElement(
        Fragment,
        null,
        props.children,
        props.open ? props.renderDrawerContent() : null,
      );
    },
  };
});

jest.mock('@/src/hooks/use-theme', () => ({
  useTheme: () => ({
    theme: {
      asset: '#1d5fad',
      assetLight: '#e8f2ff',
      border: '#dddddd',
      error: '#bb0000',
      icon: '#666666',
      onPrimary: '#ffffff',
      overlay: 'rgba(0, 0, 0, 0.4)',
      primary: '#087f5b',
      shadow: '#000000',
      primaryLight: '#e3f5ec',
      surface: '#ffffff',
      surfaceSecondary: '#eeeeee',
      text: '#111111',
      textSecondary: '#666666',
      textTertiary: '#888888',
    },
    fonts: {
      bold: 'System',
      heading: 'System',
      medium: 'System',
      numeric: 'System',
      regular: 'System',
      semibold: 'System',
      subheading: 'System',
    },
    getVariantColors: () => ({ main: '#111111' }),
  }),
}));

jest.mock('@/src/hooks/use-reduced-motion', () => ({ useReducedMotion: () => true }));
jest.mock('expo-router', () => ({
  usePathname: () => '/',
  useGlobalSearchParams: () => ({}),
}));
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => ({
    workplaceId: 'home',
    activeWorkplace: { id: 'home', name: 'Personal workplace', icon: 'briefcase' },
    isSwitchingWorkplace: mockIsSwitching,
    workplaceSwitchError: mockSwitchError,
    setWorkplaceId: mockSetWorkplaceId,
  }),
}));
jest.mock('@/src/hooks/useObservable', () => ({
  useObservable: () => ({
    data: [
      { id: 'home', name: 'Personal workplace', icon: 'briefcase' },
      { id: 'team', name: 'Team workplace', icon: 'briefcase' },
    ],
  }),
}));
jest.mock('@/src/navigation/AppNavigation', () => ({
  AppNavigation: {
    toReports: jest.fn(),
    toReportsV2: jest.fn(),
    toHub: jest.fn(),
    toPersonalizationSettings: jest.fn(),
    toCloudAccount: jest.fn(),
    toManageSpaces: jest.fn(),
    toBackupRestore: jest.fn(),
    toCaptureWorkspace: jest.fn(),
    toSpendingReminderSettings: jest.fn(),
    toTransactionInbox: jest.fn(),
    toWorkplaceManagement: jest.fn(),
    toSettings: jest.fn(),
    toWorkplaceCreation: jest.fn(),
    toAddWorkplace: jest.fn(),
  },
}));

function renderDrawer({
  visible = true,
  canOpen = true,
  route = 'index',
  permission = canOpen,
}: {
  visible?: boolean;
  canOpen?: boolean;
  route?: string;
  permission?: boolean;
} = {}) {
  const onClose = jest.fn();
  const onOpen = jest.fn();
  render(
    <PrimaryNavigationProvider
      value={{
        reportSelectionMode: jest.fn(),
        selectionModeActive: !canOpen,
        drawerVisible: visible,
        openDrawer: onOpen,
        closeDrawer: onClose,
        userName: 'Test User',
        activeRouteName: route,
        drawerSwipePermission: permission,
      }}
    >
      <NavigationDrawer>{null}</NavigationDrawer>
    </PrimaryNavigationProvider>,
  );
  return { onClose, onOpen };
}

beforeEach(() => {
  jest.spyOn(View.prototype, 'measureInWindow').mockImplementation(callback => {
    callback(0, 0, 320, 48);
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('NavigationDrawer shell', () => {
  beforeEach(() => {
    mockSwitchError = null;
    mockIsSwitching = false;
    jest.clearAllMocks();
  });

  it('shows the last sync and pending edits for the active Space', () => {
    jest.spyOn(syncStatus, 'useGlobalSyncStatus').mockReturnValue({
      ...syncStatus.getGlobalSyncStatus(),
      observation: 'ready',
      byWorkplace: new Map([
        ['home', { health: 'pending', pendingEditCount: 2, lastSyncedAt: Date.now() - 60000 }],
      ]) as unknown as syncStatus.GlobalSyncStatus['byWorkplace'],
    });
    renderDrawer();
    expect(screen.getByTestId('drawer-active-sync-detail')).toHaveTextContent(
      'Changes waiting to sync · Last synced 1m ago · 2 pending edits',
    );
  });

  it('opens profile from the account header', () => {
    const { onClose } = renderDrawer();
    fireEvent.press(screen.getByTestId('navigation-drawer-profile-trigger'));
    expect(AppNavigation.toPersonalizationSettings).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps preferences in Settings and opens the review queue directly', () => {
    const { onClose } = renderDrawer();
    expect(screen.queryByText('Spending reminders')).toBeNull();
    expect(screen.queryByText('Appearance')).toBeNull();
    expect(screen.queryByText('Automatic capture')).toBeNull();
    fireEvent.press(screen.getByText('Needs attention'));
    expect(AppNavigation.toHub).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opens the inbox directly', () => {
    renderDrawer();
    fireEvent.press(screen.getByText('Transaction inbox'));
    expect(AppNavigation.toTransactionInbox).toHaveBeenCalledTimes(1);
  });

  it('labels the workplace list separately from current workplace settings', () => {
    renderDrawer();
    fireEvent.press(screen.getByText('Manage spaces'));
    expect(AppNavigation.toManageSpaces).toHaveBeenCalledWith();
    expect(AppNavigation.toWorkplaceManagement).not.toHaveBeenCalled();
  });

  it('starts file restore from the switcher', () => {
    renderDrawer();
    fireEvent.press(screen.getByTestId('navigation-drawer-workplace-trigger'));
    fireEvent.press(screen.getByText('Restore from backup'));
    expect(AppNavigation.toBackupRestore).toHaveBeenCalledTimes(1);
  });

  it('opens Money overview from Explore as the primary Reports entry', () => {
    const { onClose } = renderDrawer();
    fireEvent.press(screen.getByText('Money overview'));
    expect(AppNavigation.toReportsV2).toHaveBeenCalledTimes(1);
    expect(AppNavigation.toReports).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('honours reduced motion and turns swiping off while the selector is open', () => {
    renderDrawer();

    expect(mockDrawerProps).toMatchObject({ open: true, reduceMotion: true, swipeEnabled: true });

    fireEvent.press(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace')),
    );
    expect(mockDrawerProps?.swipeEnabled).toBe(false);
  });

  it('opens from an edge swipe only when the drawer is allowed to open', () => {
    const { onOpen } = renderDrawer({ visible: false });
    expect(mockDrawerProps?.swipeEnabled).toBe(true);
    act(() => mockDrawerProps?.onOpen());
    expect(onOpen).toHaveBeenCalledTimes(1);

    renderDrawer({ visible: false, canOpen: false });
    expect(mockDrawerProps?.swipeEnabled).toBe(false);
  });

  it.each(['accounts', 'categories', 'commitments', 'planned-payments', 'activity'])(
    'leaves swipes on %s to the pager when the drawer is closed',
    route => {
      renderDrawer({ visible: false, route });
      expect(mockDrawerProps?.swipeEnabled).toBe(false);
    },
  );

  it('disables opening and closing swipes while switching workplaces', () => {
    mockIsSwitching = true;
    renderDrawer({ visible: false });
    expect(mockDrawerProps?.swipeEnabled).toBe(false);
    renderDrawer();
    expect(mockDrawerProps?.swipeEnabled).toBe(false);
  });

  it('uses shared pager blockers for opening, but keeps drawer closing available', () => {
    renderDrawer({ visible: false, permission: false });
    expect(mockDrawerProps?.swipeEnabled).toBe(false);
    renderDrawer({ visible: true, permission: false });
    expect(mockDrawerProps?.swipeEnabled).toBe(true);
  });

  it('presents the web drawer without mounting the native gesture drawer', () => {
    const props: ComponentProps<typeof WebDrawerFrame> = {
      open: false,
      onOpen: jest.fn(),
      onClose: jest.fn(),
      onRequestClose: jest.fn(),
      swipeEnabled: true,
      swipeEdgeWidth: 320,
      drawerStyle: { width: 280 },
      drawerContent: <View testID="browser-drawer-content" />,
      children: null,
    };
    mockDrawerProps = undefined;
    const { rerender } = render(<WebDrawerFrame {...props} />);

    expect(screen.queryByTestId('browser-drawer-content')).toBeNull();
    rerender(<WebDrawerFrame {...props} open />);

    expect(screen.getByTestId('browser-drawer-content')).toBeTruthy();
    expect(mockDrawerProps).toBeUndefined();
  });

  it('accepts left swipes to close from any primary page', () => {
    renderDrawer({ route: 'accounts' });
    expect(mockDrawerProps?.swipeEnabled).toBe(true);
    const pan = { config: {} };
    mockDrawerProps?.configureGestureHandler?.(pan as never);
    expect(pan.config).toEqual({
      activeOffsetXStart: -20,
      activeOffsetXEnd: undefined,
      failOffsetXStart: undefined,
      failOffsetXEnd: 20,
    });
  });

  it('uses full-width closed-drawer hitSlop on iOS Dashboard', () => {
    const pan = { config: {} };

    render(
      <PrimaryNavigationProvider
        value={{
          reportSelectionMode: jest.fn(),
          selectionModeActive: false,
          drawerVisible: false,
          openDrawer: jest.fn(),
          closeDrawer: jest.fn(),
          userName: 'Test User',
          activeRouteName: 'index',
          drawerSwipePermission: true,
        }}
      >
        <NavigationDrawer>{null}</NavigationDrawer>
      </PrimaryNavigationProvider>,
    );

    expect(Platform.OS).toBe('ios');
    expect(mockDrawerProps?.swipeEdgeWidth).toBeGreaterThan(32);
    mockDrawerProps?.configureGestureHandler?.(pan as never);
    expect(pan.config).toEqual({
      activeOffsetXStart: undefined,
      activeOffsetXEnd: 20,
      failOffsetXStart: -20,
      failOffsetXEnd: undefined,
    });
  });

  it('uses full-width closed-drawer hitSlop on Android Dashboard', () => {
    const previousOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });

    try {
      render(
        <PrimaryNavigationProvider
          value={{
            reportSelectionMode: jest.fn(),
            selectionModeActive: false,
            drawerVisible: false,
            openDrawer: jest.fn(),
            closeDrawer: jest.fn(),
            userName: 'Test User',
            activeRouteName: 'index',
            drawerSwipePermission: true,
          }}
        >
          <NavigationDrawer>{null}</NavigationDrawer>
        </PrimaryNavigationProvider>,
      );

      expect(mockDrawerProps?.swipeEdgeWidth).toBeGreaterThan(32);
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => previousOS });
    }
  });

  it('closes the selector, then the drawer, on the Android back button', () => {
    const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    });
    const { onClose } = renderDrawer();

    fireEvent.press(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace')),
    );
    act(() => {
      expect(handlers.at(-1)?.({} as never)).toBe(true);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('radio', { name: 'Team workplace' })).toBeNull();

    act(() => {
      expect(handlers.at(-1)?.({} as never)).toBe(true);
    });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('NavigationDrawer workplace selector', () => {
  beforeEach(() => {
    mockSwitchError = null;
    mockIsSwitching = false;
    jest.clearAllMocks();
  });

  it('marks the active workplace in one radio group and separates workplace actions', () => {
    renderDrawer();

    fireEvent.press(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace')),
    );

    expect(screen.getAllByText('Personal workplace')).toHaveLength(2);
    expect(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace'))
        .props.accessibilityState,
    ).toMatchObject({ expanded: true });
    expect(
      screen.getByRole('radiogroup', { name: AppConfig.strings.navigation.workplacesGroup }),
    ).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'Personal workplace' }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    expect(
      screen.getByRole('radio', { name: 'Team workplace' }).props.accessibilityState,
    ).toMatchObject({ checked: false });
    expect(screen.getByText(AppConfig.strings.settings.workplacePicker.create)).toBeTruthy();
    expect(screen.getByText(AppConfig.strings.settings.workplacePicker.import)).toBeTruthy();
  });

  it('switches directly to another workplace and collapses the selector', () => {
    renderDrawer();

    fireEvent.press(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace')),
    );
    fireEvent.press(screen.getByRole('radio', { name: 'Team workplace' }));

    expect(mockSetWorkplaceId).toHaveBeenCalledWith('team');
    expect(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace'))
        .props.accessibilityState,
    ).toMatchObject({ expanded: false });
    expect(
      screen.queryByRole('radiogroup', { name: AppConfig.strings.navigation.workplacesGroup }),
    ).toBeNull();
  });

  it('shows switch errors inside the expanded selector', () => {
    mockSwitchError = 'Workplace unavailable';
    renderDrawer();
    fireEvent.press(
      screen.getByLabelText(AppConfig.strings.navigation.activeWorkplace('Personal workplace')),
    );
    expect(screen.getByText('Workplace unavailable')).toBeTruthy();
  });
});

it('opens cloud account management for a cloud-only space', async () => {
  mockCloudConfigured = true;
  mockCloudSession.mockResolvedValue({ user: { email: 'ada@example.com' } });
  mockLocalList.mockResolvedValue([]);
  mockCloudList.mockResolvedValue({
    workplaces: [
      {
        workplaceId: 'cloud',
        name: 'Cloud space',
        defaultCurrencyCode: 'USD',
        lifecycleStatus: 'active',
      },
    ],
  });
  const { onClose } = renderDrawer();
  await waitFor(() => expect(mockCloudList).toHaveBeenCalled());
  fireEvent.press(screen.getByTestId('navigation-drawer-workplace-trigger'));
  fireEvent.press(await screen.findByTestId('navigation-drawer-cloud-cloud'));
  await waitFor(() => expect(AppNavigation.toManageSpaces).toHaveBeenCalled());
  expect(mockCloudDownload).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
  mockCloudConfigured = false;
});

it.each([
  [
    new SyncError('installation_revoked', 'INSTALLATION_REVOKED'),
    CLOUD_ACCOUNT_STRINGS.installationRevokedError,
    false,
  ],
  [new Error('offline'), CLOUD_ACCOUNT_STRINGS.cloudLoadFailed, true],
])(
  'shows cloud listing errors with retry only when recoverable',
  async (failure, message, retryable) => {
    mockCloudConfigured = true;
    mockCloudSession.mockResolvedValue({ user: { email: 'ada@example.com' } });
    mockLocalList.mockResolvedValue([]);
    mockCloudList.mockReset().mockRejectedValueOnce(failure).mockResolvedValue({ workplaces: [] });
    renderDrawer();
    fireEvent.press(screen.getByTestId('navigation-drawer-workplace-trigger'));
    const row = await screen.findByText(message);
    if (retryable) {
      fireEvent.press(row);
      await waitFor(() => expect(mockCloudList).toHaveBeenCalledTimes(2));
    } else {
      fireEvent.press(row);
      expect(mockCloudList).toHaveBeenCalledTimes(1);
    }
    mockCloudConfigured = false;
  },
);
