import { reactiveCacheCoordinator } from '@/src/services/reactive/ReactiveCacheCoordinator';
import { render } from '@/src/testing/render';
import { Redirect, router } from 'expo-router';
import AccountsRoute from '../../../app/(tabs)/accounts';
import ActivityRoute from '../../../app/(tabs)/activity';
import CategoriesRoute from '../../../app/(tabs)/categories';
import IndexRoute from '../../../app/(tabs)/index';
import PlannedPaymentsRoute from '../../../app/(tabs)/planned-payments';
import AboutSupportSettingsRoute from '../../../app/about-support-settings';
import AccountCreationRoute from '../../../app/account-creation';
import AccountDetailsRoute from '../../../app/account-details';
import AccountManagementRoute from '../../../app/account-management';
import AccountMatcherEditorRoute from '../../../app/account-matcher-editor';
import AppearanceSettingsRoute from '../../../app/appearance-settings';
import AuditLogRoute from '../../../app/audit-log';
import BudgetDetailsRoute from '../../../app/budget-details';
import CaptureHistorySuggestionsRoute from '../../../app/capture-history-suggestions';
import CaptureMixedSuggestionsRoute from '../../../app/capture-mixed-suggestions';
import CaptureSuggestionsRoute from '../../../app/capture-suggestions';
import CategoryCreationRoute from '../../../app/category-creation';
import CloudAccountRoute from '../../../app/cloud-account';
import DataManagementSettingsRoute from '../../../app/data-management-settings';
import DeviceSettingsRoute from '../../../app/device-settings';
import HubRoute from '../../../app/hub';
import ImportSelectionRoute from '../../../app/import-selection';
import JournalBalanceReviewRoute from '../../../app/journal-balance-review';
import JournalDetailsRoute from '../../../app/journal-details';
import JournalEntryRoute from '../../../app/journal-entry';
import JournalSearchRoute from '../../../app/journal-search';
import MaintenanceSettingsRoute from '../../../app/maintenance-settings';
import ManageSpacesRoute from '../../../app/manage-spaces';
import NotificationSettingsRoute from '../../../app/notification-settings';
import PersonalizationSettingsRoute from '../../../app/personalization-settings';
import PlannedPaymentDetailsRoute from '../../../app/planned-payment-details';
import PlannedPaymentFormRoute from '../../../app/planned-payment-form';
import PrivacyNoticeRoute from '../../../app/privacy-notice';
import PrivacySecuritySettingsRoute from '../../../app/privacy-security-settings';
import ReportsRoute from '../../../app/reports';
import ReportsV2Route from '../../../app/reports-v2';
import ResetPasswordRoute from '../../../app/reset-password';
import SettingsRoute from '../../../app/settings';
import SettleUpRoute from '../../../app/settle-up';
import SmsInboxRoute from '../../../app/sms-inbox';
import SmsSettingsRoute from '../../../app/sms-settings';
import SyncConflictsRoute from '../../../app/sync-conflicts';
import TransactionCaptureRoute from '../../../app/transaction-capture';
import WidgetRoute from '../../../app/widget';
import WorkplaceManagementRoute from '../../../app/workplace-management';
import { SharingProvider } from '@/src/contexts/SharingContext';
import { ChartInteractionProvider } from '@/src/components/charts/ChartInteractionProvider';
import { AccountsGroupProvider } from '@/src/features/accounts/AccountsGroupProvider';
import { Animated } from 'react-native';
const mockWorkplace = {
  workplaceId: 'test',
  activeWorkplace: { id: 'test', name: 'Personal', defaultCurrencyCode: 'USD' },
  defaultCurrencyCode: 'USD',
  isSwitchingWorkplace: false,
};
jest.mock('@/src/contexts/WorkplaceContext', () => ({
  useWorkplace: () => mockWorkplace,
  useOptionalWorkplace: () => mockWorkplace,
}));
jest.mock('@shopify/flash-list', () => ({
  FlashList: jest.requireActual('react-native').FlatList,
}));
let path = '';
const navigation = { isFocused: () => true, addListener: () => () => {} };
const parameters: Record<string, Record<string, string>> = {
  'account-details': { accountId: 'missing' },
  'budget-details': { id: 'missing' },
  'journal-details': { journalId: 'missing' },
  'planned-payment-details': { id: 'missing' },
};
const empty = {};
Object.assign(jest.requireMock('expo-router'), {
  Redirect: 'Redirect',
  useSegments: () => [],
  useNavigation: () => navigation,
  useScrollToTop: jest.fn(),
  usePreventRemove: jest.fn(),
  usePathname: () => '/' + path,
  useLocalSearchParams: () => parameters[path] ?? empty,
  router: { replace: jest.fn() },
});
beforeAll(() => {
  for (const kind of ['timing', 'spring'] as const)
    jest
      .spyOn(Animated, kind)
      .mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
});
afterAll(() => {
  jest.restoreAllMocks();
});
jest.mock('expo-speech-recognition', () => ({
  useSpeechRecognitionEvent: jest.fn(),
  ExpoSpeechRecognitionModule: { abort: jest.fn() },
}));
// Exercise the first committed frame before asynchronous subscriptions change the data.
const cases = [
  { route: '(tabs)/accounts', Screen: AccountsRoute, label: 'Net Worth' },
  { route: '(tabs)/activity', Screen: ActivityRoute, label: 'Transactions' },
  { route: '(tabs)/categories', Screen: CategoriesRoute, label: 'Net Inflow' },
  { route: '(tabs)/index', Screen: IndexRoute, label: 'Safe to Spend' },
  { route: '(tabs)/planned-payments', Screen: PlannedPaymentsRoute, label: 'Plans' },
  { route: 'about-support-settings', Screen: AboutSupportSettingsRoute, label: 'About & Support' },
  { route: 'account-creation', Screen: AccountCreationRoute, label: 'New bank account' },
  { route: 'account-details', Screen: AccountDetailsRoute, label: 'Account Details' },
  { route: 'account-management', Screen: AccountManagementRoute, label: 'Organize accounts' },
  { route: 'account-matcher-editor', Screen: AccountMatcherEditorRoute, label: 'New message rule' },
  { route: 'appearance-settings', Screen: AppearanceSettingsRoute, label: 'Appearance' },
  { route: 'audit-log', Screen: AuditLogRoute, label: 'Change history' },
  { route: 'budget-details', Screen: BudgetDetailsRoute, label: 'Budget not found' },
  {
    route: 'capture-history-suggestions',
    Screen: CaptureHistorySuggestionsRoute,
    label: 'Suggestions from SMS history',
  },
  {
    route: 'capture-mixed-suggestions',
    Screen: CaptureMixedSuggestionsRoute,
    label: 'Different past categories',
  },
  { route: 'capture-suggestions', Screen: CaptureSuggestionsRoute, label: 'Matching suggestions' },
  { route: 'category-creation', Screen: CategoryCreationRoute, label: 'New Category' },
  { route: 'cloud-account', Screen: CloudAccountRoute, label: 'Account' },
  {
    route: 'data-management-settings',
    Screen: DataManagementSettingsRoute,
    label: 'Data & Backup',
  },
  { route: 'device-settings', Screen: DeviceSettingsRoute, label: 'Registered devices' },
  { route: 'hub', Screen: HubRoute, label: 'Needs attention' },
  { route: 'import-selection', Screen: ImportSelectionRoute, label: 'Loading…' },
  {
    route: 'journal-balance-review',
    Screen: JournalBalanceReviewRoute,
    label: 'Unbalanced Entries',
  },
  { route: 'journal-details', Screen: JournalDetailsRoute, label: 'Transaction not found' },
  { route: 'journal-entry', Screen: JournalEntryRoute, label: 'New transaction' },
  { route: 'journal-search', Screen: JournalSearchRoute, label: 'Search' },
  { route: 'maintenance-settings', Screen: MaintenanceSettingsRoute, label: 'Maintenance' },
  { route: 'manage-spaces', Screen: ManageSpacesRoute, label: 'Manage spaces' },
  {
    route: 'notification-settings',
    Screen: NotificationSettingsRoute,
    label: 'Spending reminders',
  },
  { route: 'personalization-settings', Screen: PersonalizationSettingsRoute, label: 'Account' },
  {
    route: 'planned-payment-details',
    Screen: PlannedPaymentDetailsRoute,
    label: 'Planned payment not found',
  },
  { route: 'planned-payment-form', Screen: PlannedPaymentFormRoute, label: 'New Planned Payment' },
  { route: 'privacy-notice', Screen: PrivacyNoticeRoute, label: 'Privacy & data' },
  {
    route: 'privacy-security-settings',
    Screen: PrivacySecuritySettingsRoute,
    label: 'Privacy & Security',
  },
  { route: 'reports', Screen: ReportsRoute, label: 'Reports' },
  { route: 'reports-v2', Screen: ReportsV2Route, label: 'Money overview' },
  { route: 'reset-password', Screen: ResetPasswordRoute, label: 'Reset password' },
  { route: 'settings', Screen: SettingsRoute, label: 'Settings' },
  { route: 'settle-up', Screen: SettleUpRoute, label: 'Person not found' },
  { route: 'sms-inbox', Screen: SmsInboxRoute, label: 'Transaction inbox' },
  { route: 'sms-settings', Screen: SmsSettingsRoute, label: 'SMS settings' },
  { route: 'sync-conflicts', Screen: SyncConflictsRoute, label: 'Sync is not enabled here' },
  { route: 'transaction-capture', Screen: TransactionCaptureRoute, label: 'Automatic capture' },
  { route: 'widget', Screen: WidgetRoute, label: '' },
  { route: 'workplace-management', Screen: WorkplaceManagementRoute, label: 'Space settings' },
];

it.each(cases)('opens $route', ({ route, Screen, label }) => {
  path = route;
  const page = <Screen />;
  const ui = render(
    <SharingProvider>
      <ChartInteractionProvider>
        {route === '(tabs)/accounts' || route === '(tabs)/categories' ? (
          <AccountsGroupProvider active>{page}</AccountsGroupProvider>
        ) : (
          page
        )}
      </ChartInteractionProvider>
    </SharingProvider>,
  );
  try {
    if (route === 'widget') expect(ui.UNSAFE_getByType(Redirect).props.href).toBe('/(tabs)');
    else if (route === 'import-selection')
      expect(router.replace).toHaveBeenCalledWith({
        pathname: '/onboarding',
        params: { journey: 'picker_restore' },
      });
    else expect(ui.getAllByText(label).length).toBeGreaterThan(0);
  } finally {
    ui.unmount();
    // Cached insight streams keep hourly refresh timers alive beyond the screen lifetime.
    reactiveCacheCoordinator.clearAll();
  }
});
