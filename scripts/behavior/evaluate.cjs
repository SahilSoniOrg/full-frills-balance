const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
}

function listRoutes(appDirectory = path.join(ROOT, 'app')) {
  return fs
    .readdirSync(appDirectory, { recursive: true })
    .map(file => String(file).split(path.sep).join('/'))
    .filter(
      file => /\.[jt]sx?$/.test(file) && !/(^|\/)(_layout|\+native-intent)\.[jt]sx?$/.test(file),
    )
    .map(file => file.replace(/\.[jt]sx?$/, ''))
    .sort();
}

function listControls(coreDirectory = path.join(ROOT, 'src/components/core')) {
  return fs
    .readdirSync(coreDirectory)
    .filter(file => file.endsWith('.tsx'))
    .filter(file =>
      /PressScaleTouchable|Pressable|TextInput|GestureDetector/.test(
        fs.readFileSync(path.join(coreDirectory, file), 'utf8'),
      ),
    )
    .map(file => file.replace(/\.tsx$/, ''))
    .sort();
}

function inventoryReport(options = {}) {
  const criteria = options.criteria ?? readJson('scripts/behavior/criteria.json');
  const routeBacklog = options.routeBacklog ?? readJson('scripts/behavior/unmapped.json');
  const controlBacklog =
    options.controlBacklog ?? readJson('scripts/behavior/unmapped-controls.json');
  const routes = options.routes ?? listRoutes();
  const controls = options.controls ?? listControls();
  const mappedRoutes = new Set(criteria.flatMap(group => group.routes ?? []));
  const mappedControls = new Set(criteria.flatMap(group => group.controls ?? []));
  const unmappedRoutes = routes.filter(route => !mappedRoutes.has(route));
  const unmappedControls = controls.filter(control => !mappedControls.has(control));
  const errors = [];

  for (const route of unmappedRoutes) {
    if (!routeBacklog.includes(route)) errors.push(`Unreviewed route: ${route}`);
  }
  for (const route of new Set([...mappedRoutes, ...routeBacklog])) {
    if (!routes.includes(route)) errors.push(`Removed route: ${route}`);
    if (mappedRoutes.has(route) && routeBacklog.includes(route)) {
      errors.push(`Remove mapped route from backlog: ${route}`);
    }
  }
  for (const control of unmappedControls) {
    if (!controlBacklog.includes(control)) errors.push(`Unreviewed control: ${control}`);
  }
  for (const control of new Set([...mappedControls, ...controlBacklog])) {
    if (!controls.includes(control)) errors.push(`Removed control: ${control}`);
    if (mappedControls.has(control) && controlBacklog.includes(control)) {
      errors.push(`Remove mapped control from backlog: ${control}`);
    }
  }

  return {
    criteria,
    routes,
    controls,
    unmappedRoutes,
    unmappedControls,
    errors,
  };
}

// Direct mounts are matched to the exact Jest assertion, independently of route associations.
const screenTargets = {
  '(tabs)/accounts': 'AccountsListScreen',
  '(tabs)/activity': 'JournalScreen',
  '(tabs)/categories': 'AccountsListScreen',
  '(tabs)/index': 'DashboardScreen',
  '(tabs)/planned-payments': 'CommitmentsPage',
  'about-support-settings': 'AboutSupportSettingsScreen',
  'account-creation': 'AccountCreationScreen',
  'account-details': 'withPrivacyScope(AccountDetailsScreen)',
  'account-management': 'AccountManagementScreen',
  'account-matcher-editor': 'AccountMatcherEditorScreen',
  'appearance-settings': 'AppearanceSettingsScreen',
  'audit-log': 'withPrivacyScope(AuditLogScreen)',
  'budget-details': 'withPrivacyScope(BudgetDetailScreenInner)',
  'capture-history-suggestions': 'withPrivacyScope(SmsHistorySuggestionsScreen)',
  'capture-mixed-suggestions': 'withPrivacyScope(MixedHistorySuggestionsScreen)',
  'capture-suggestions': 'withPrivacyScope(CaptureSuggestionsScreen)',
  'category-creation': 'AccountCreationScreen',
  'cloud-account': 'CloudAccountScreen',
  'data-management-settings': 'DataManagementSettingsView',
  'device-settings': 'DeviceSettingsView',
  hub: 'withPrivacyScope(HubScreen)',
  'import-selection': 'ImportSelectionScreen',
  'journal-balance-review': 'withPrivacyScope(JournalBalanceReviewScreen)',
  'journal-details': 'withPrivacyScope(JournalDetailsScreen)',
  'journal-entry': 'withArchiveVisibilityScope(EntryScreen)',
  'journal-search': 'withPrivacyScope(JournalSearchScreen)',
  'maintenance-settings': 'MaintenanceSettingsView',
  'manage-spaces': 'ManageSpacesView',
  'notification-settings': 'NotificationSettingsView',
  'personalization-settings': 'PersonalizationSettingsScreen',
  'planned-payment-details': 'withPrivacyScope(PlannedPaymentDetailsScreen)',
  'planned-payment-form': 'PlannedPaymentFormScreen',
  'privacy-notice': 'PrivacyNoticeScreen',
  'privacy-security-settings': 'PrivacySecuritySettingsScreen',
  reports: 'withPrivacyScope(ReportsScreen)',
  'reports-v2': 'withPrivacyScope(ReportsV2Screen)',
  'reset-password': 'ResetPasswordScreen',
  settings: 'SettingsScreen',
  'settle-up': 'withPrivacyScope(SettleUpScreenContent)',
  'sms-inbox': 'withPrivacyScope(TransactionInboxScreen)',
  'sms-settings': 'SmsSettingsScreen',
  'sync-conflicts': 'SyncConflictsScreen',
  'transaction-capture': 'withPrivacyScope(CaptureWorkspaceScreen)',
  widget: 'WidgetLaunchRoute',
  'workplace-management': 'WorkplaceSettingsScreen',

  index: 'RootIndexScreen',
  'account-matchers': 'withPrivacyScope(AccountMatcherManagementScreen)',
  'budget-edit': 'withPrivacyScope(BudgetEditScreen)',
  'insight-details': 'InsightDetailsScreen',
  '(tabs)/commitments': 'CommitmentsPage',
  'categorization-review': 'withPrivacyScope(CategorizationReviewScreen)',
  onboarding: 'OnboardingScreen',
  '(tabs)/people': 'PeopleListScreen',
  'person-creation': 'PersonCreationScreen',
  'person-details': 'withPrivacyScope(PersonDetailsScreenContent)',
  '+not-found': 'NotFoundScreen',
  '_design-preview': 'DesignPreviewScreen',
};
function evaluate(results, options = {}) {
  const inventory = inventoryReport(options);
  const errors = [...inventory.errors];
  const seed = Number(process.env.FUZZ_SEED ?? 4729);
  const steps = Number(options.steps ?? process.env.FUZZ_STEPS ?? 32);
  const events = options.events ?? [];
  const mounted = new Set();
  const mountedControls = new Set();
  const componentNames = { AppTabs: 'AppTabsComponent', ListRow: 'ListRowBase' };
  const registered = new Set();
  if (!Number.isInteger(steps) || steps < 32 || steps > 1000)
    errors.push('Release checks require at least 32 fuzz steps');

  const checks = inventory.criteria.flatMap(
    ({ area, suite, tests, routes = [], controls = [], evidence, fuzz }) => {
      if (!['logic', 'component', 'integration', 'screen'].includes(evidence))
        errors.push('Invalid evidence for ' + area);
      if (routes.length > 3 || (controls.length && routes.length))
        errors.push('Split unrelated targets: ' + area);
      if (
        evidence === 'screen' &&
        (routes.length !== 1 || !Object.hasOwn(screenTargets, routes[0]))
      )
        errors.push('Unknown screen: ' + area);
      if (controls.length && evidence !== 'component')
        errors.push('Controls require component tests: ' + area);
      const file = results.find(
        result => path.relative(ROOT, result.testFilePath).split(path.sep).join('/') === suite,
      );
      if (!tests.length) errors.push(`No criteria for ${area}`);
      return tests.map(title => {
        const matches = file?.testResults.filter(test => test.title === title) ?? [];
        const status = matches.length > 1 ? 'ambiguous' : (matches[0]?.status ?? 'missing');
        if (status !== 'passed') errors.push(`${area}: ${title} (${status})`);
        const key = suite + '#' + title;
        if (registered.has(key)) errors.push('Duplicate criterion: ' + key);
        registered.add(key);
        const observed = events.filter(
          e => e.suite === suite && e.fullName === matches[0]?.fullName,
        );
        if (status === 'passed') {
          for (const control of controls) {
            const target = componentNames[control] ?? control;
            if (observed.some(e => e.kind === 'mount' && e.component === target))
              mountedControls.add(control);
            else errors.push('Missing control mount: ' + control + ' in ' + key);
          }
        }
        if (status === 'passed' && evidence === 'screen') {
          if (observed.some(e => e.kind === 'mount' && e.component === screenTargets[routes[0]]))
            mounted.add(routes[0]);
          else errors.push('Missing screen mount: ' + key);
        }
        if (status === 'passed' && (fuzz || suite.includes('.fuzz.test.'))) {
          const traces = observed.filter(e => e.kind === 'fuzz');
          if (
            !traces.length ||
            traces.some(
              t => t.seed !== seed || !Number.isInteger(t.completed) || t.completed < steps,
            )
          )
            errors.push('Missing or short fuzz execution: ' + key);
        }
        return { area, suite, title, status, routes, controls, evidence };
      });
    },
  );
  if (!checks.length) errors.push('Empty behavior registry');
  for (const route of inventory.routes) {
    if (
      Object.hasOwn(screenTargets, route) &&
      !inventory.criteria.some(
        group => group.evidence === 'screen' && group.routes?.includes(route),
      )
    ) {
      errors.push('Required screen criterion removed: ' + route);
    }
  }

  return {
    checks,
    mounted: [...mounted].sort(),
    mountedControls: [...mountedControls].sort(),
    withoutControlMount: inventory.controls.filter(control => !mountedControls.has(control)),
    withoutMount: inventory.routes.filter(route => !mounted.has(route)),
    traces: events.filter(event => event.kind === 'fuzz'),
    resources: events.filter(event => event.kind === 'resources'),
    errors,
    unmapped: inventory.unmappedRoutes,
    unmappedControls: inventory.unmappedControls,
    routeCount: inventory.routes.length,
    controlCount: inventory.controls.length,
    seed,
    steps,
  };
}

module.exports = { evaluate, inventoryReport, listControls, listRoutes };
