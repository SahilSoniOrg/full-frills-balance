# Navigation coherence audit

I traced the drawer, primary tabs, Settings rows, search results and destination handlers in source. The examples use Classic wording. The findings describe reachable behavior and likely friction. No device walkthrough or user study was performed.

## Fix misleading outcomes first

### 1. Search loses the distinction between removing a copy and deleting shared data

Search for “delete workplace” with a synced workplace active. The catalog always offers “Delete workplace” and targets `delete-workplace`. Only local workplaces render that target. Synced workplaces have separate controls for removing the device copy and deleting from cloud and device. Search opens the screen without a matching row. It does not execute deletion.

**SPLIT** the result by sync state. Use the exact visible labels and focus IDs. While state is unknown, link to the workplace overview. Verify each result only scrolls to the appropriate control and still requires the normal review.

Evidence — [catalog](../../src/features/settings/components/settingsSections.ts), [conditional controls](../../src/features/settings/components/WorkplaceSettingsView.tsx#L272).

### 2. The privacy eye promises a smaller scope than it has

The eye describes changing visibility “on this page only”. Budgets and Planned Payments share the Plans override. Revealing money on Budgets can also reveal amounts on Planned Payments. An override can survive a change to the global preference during the session.

**SPLIT** overrides by page if the page-only promise is intended. Otherwise name the affected tab in the hint and expose a way to return to the global default. Test revealing amounts, navigating to a sibling, and changing the default in Settings.

Evidence — [eye](../../src/components/shared/PrivacyToggleButton.tsx), [group key](../../src/features/navigation/PrimaryPagerNavigator.shared.tsx#L79), [override lifetime](../../src/contexts/PrivacyScope.tsx#L38), [wording](../../src/constants/copy/classic/classicUiStrings.ts#L1656).

### 3. “Workplace settings” has two destinations

The drawer opens Manage Spaces. The identically named Settings row opens currency, forecasting, sync and deletion for the active workplace. Settings also has a separate Manage Spaces row. Classic wording mixes “Space” and “workplace” within this flow.

**MERGE** the drawer shortcut and the all-workplaces row around one shared label and destination. Use “Manage workplaces” and “Settings for [name]” in Classic, with “spaces” wherever the selected wording uses that noun. Keep the current name visible on the detail screen.

Evidence — [drawer](../../src/features/navigation/NavigationDrawer.tsx#L533), [Settings actions](../../src/features/settings/components/SettingsView.tsx#L143), [shared copy](../../src/features/settings/components/accountSpacesCopy.ts).

## Make everyday tasks easier to find

### 4. Creation is hidden behind switching

The drawer selector offers Create workplace and Import workplace. Manage Spaces offers Open or Manage for local entries but lacks those creation and file restore actions. Searching “restore” can lead to Manage Spaces before Restore Backup. Import workplace and Restore Backup both enter the same file restore journey, using different navigation history operations.

**MERGE** creation and file restore entry points into Manage workplaces, retaining selector shortcuts. Label file restore “Restore from backup” everywhere. Keep cloud download and recovery of recently deleted items distinct. Check that Cancel returns to the entry screen from both paths.

Evidence — [selector](../../src/features/navigation/NavigationDrawer.tsx#L730), [manager](../../src/features/settings/components/ManageSpacesView.tsx), [data management](../../src/features/settings/components/DataManagementSettingsView.tsx#L36), [routing](../../src/navigation/AppNavigation.ts#L190).

### 5. Review, Capture & review and Transaction inbox compete

Review aggregates sync issues, failed and pending imports, overdue accounts and categorization. Capture & review combines automatic capture rules with links to several of those same tasks. The drawer puts Transaction inbox under This device, separated from Transactions. On native, searching “transaction inbox” returns two identically titled choices. One opens the inbox and the other highlights a link to it.

**SPLIT** the roles. Use “Needs attention” for the combined queue, “Transaction inbox” for individual imports and “Automatic capture” for setup and matching rules. Keep contextual links from setup to the queues. Return one direct inbox result wherever available.

Evidence — [Review](../../src/features/hub/components/HubView.tsx#L187), [capture](../../src/features/settings/components/CaptureWorkspaceView.tsx#L155), [search](../../src/features/settings/components/settingsSections.ts), [drawer groups](../../src/features/navigation/NavigationDrawer.tsx#L96).

### 6. People is hidden twice

Accounts opens Accounts. The header chevron and position marks are the clues that Categories and People are available. Long-pressing Accounts explains accounts and categories but omits People. Even searching Settings for “auto-settle” misses the existing “Auto-settle People balances” switch under workplace money defaults.

**MERGE** the visible sibling labels and accessibility hints around the primary page list. Show Accounts / Categories / People and Budgets / Planned Payments as labeled choices within each group. Index the switch with its existing focus ID and link to it from People with the active workplace named.

Evidence — [page groups](../../src/navigation/primaryPages.ts), [header](../../src/features/navigation/HomeV2Header.tsx#L124), [tab help](../../src/features/navigation/PrimaryTabBar.tsx#L81), [switch](../../src/features/settings/components/WorkplaceSettingsView.tsx#L230).

### 7. Account and device labels overpromise

The drawer calls the profile button “Profile”, the destination is Account, and search excludes the Account row itself. Searching “profile” points at the name field. Account repeats Manage Spaces and Devices from Settings. “Devices & Sessions” shows registered devices and status, with no session controls. Its search terms include SMS import, which leads to an unrelated device list.

**DELETE** misleading session and SMS wording from the device listing. Use “Registered devices” consistently. Make Account searchable under profile and sign-in terms as appropriate. Keep direct shortcuts when their labels match the destination.

Evidence — [Account](../../src/features/settings/components/PersonalizationSettingsView.tsx), [devices](../../src/features/settings/components/DeviceSettingsView.tsx), [catalog](../../src/features/settings/components/settingsSections.ts).

## Proposed navigation

| Surface | What belongs there |
| --- | --- |
| Primary tabs | Dashboard, Accounts, Plans, Transactions, with named sibling pages |
| Drawer header | Account, current workplace switcher, Manage workplaces |
| Drawer destinations | Money overview, Needs attention, Transaction inbox |
| Drawer footer | All settings |
| Settings · Account | Profile and sign-in, registered devices |
| Settings · Workplaces | Manage workplaces, Settings for [name], automatic capture for the active workplace with device-wide source controls clearly marked |
| Settings · Preferences | Appearance, spending reminders, privacy and security |
| Settings · Data and support | Backup and restore, history, maintenance, help |

Move Appearance and Spending reminders out of the drawer after checking shortcut usage. They are valid shortcuts, but currently occupy a whole section while People has no visible label on the Accounts landing page. Preserve relevant shortcuts from dashboard warnings and review items.

## Verification

The existing drawer, Settings catalog and AppNavigation suites passed all 70 tests. They check route wiring and catalog behavior. Add cross-surface checks for matching labels and destinations, unique inbox results, and valid focus targets for local and synced states. For a first-use walkthrough, ask someone to create a second workplace, change only its currency, find a failed import, find People and remove only a device copy. Record first taps and backtracking. Stop before confirming removal.
