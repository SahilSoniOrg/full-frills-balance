import { element, by, waitFor } from 'detox';
import {
  budgets,
  accounts,
  contextualAdd,
  dashboard,
  navigation,
  plannedPayments,
  tabs,
} from '../../screens';
import { LONG_TIMEOUT_MS } from '../../constants/timeouts';
import { assertVisibleById, assertTextVisible } from '../assertions';
import { tapById, tapByLabel, tapByText, typeById, waitForEnabledById } from './elementActions';

export async function assertAccountNameOnList(
  name: string,
  sectionFallback: RegExp = /^Money you have(?:,|$)/,
): Promise<void> {
  const accountCards = element(by.id('account-card-open'));
  const readAccountLabels = async (): Promise<string[]> => {
    const attributes = await accountCards.getAttributes();
    const candidates = 'elements' in attributes ? attributes.elements : [attributes];
    return candidates.map(candidate => candidate.label ?? candidate.text ?? '');
  };

  let labels: string[] = [];
  try {
    labels = await readAccountLabels();
  } catch {
    // A collapsed account section may not have mounted its cards yet.
  }

  if (!labels.some(label => label.includes(name))) {
    await tapByLabel(sectionFallback);
    await waitFor(accountCards.atIndex(0)).toExist().withTimeout(LONG_TIMEOUT_MS);
    labels = await readAccountLabels();
  }

  if (!labels.some(label => label.includes(name))) {
    throw new Error(
      `Account "${name}" was not found in account card labels: ${labels.join(' | ') || '(none)'}`,
    );
  }
}

async function returnToMainTabs(): Promise<void> {
  const tab = element(by.id(dashboard.tab));
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await waitFor(tab).toBeVisible().withTimeout(3000);
      return;
    } catch {
      try {
        await element(by.id('nav-back-button')).tap();
      } catch {
        break;
      }
    }
  }
  await waitFor(tab).toBeVisible().withTimeout(LONG_TIMEOUT_MS);
}

export async function openDashboardTab(): Promise<void> {
  await returnToMainTabs();
  await tapById(dashboard.tab, LONG_TIMEOUT_MS);
  await assertVisibleById(dashboard.screen);
}

export async function openSettingsFromDrawer(): Promise<void> {
  await waitForEnabledById(navigation.headerTrigger, LONG_TIMEOUT_MS);
  await tapByLabel(/^Open navigation drawer\./, LONG_TIMEOUT_MS);
  await waitFor(element(by.id(navigation.drawerClose)))
    .toBeVisible()
    .withTimeout(10000);
  await tapById(navigation.allSettings, LONG_TIMEOUT_MS);
}

export async function openAccountsTab(): Promise<void> {
  const accountsTab = element(by.label('Open Accounts'));
  await waitFor(accountsTab).toBeVisible().withTimeout(LONG_TIMEOUT_MS);
  await accountsTab.tap();
  await waitFor(element(by.label('Add to Accounts')))
    .toBeVisible()
    .withTimeout(LONG_TIMEOUT_MS);
}

export async function openCommitmentsTab(): Promise<void> {
  await tapById(tabs.commitments, LONG_TIMEOUT_MS);
  await waitFor(element(by.label('Add to Plans')))
    .toBeVisible()
    .withTimeout(LONG_TIMEOUT_MS);
}

export async function createAssetAccount(name: string): Promise<void> {
  await openAccountsTab();
  await tapById(contextualAdd.trigger);
  await tapById(contextualAdd.account);
  await typeById('hero-name-input', name);
  await element(by.id('hero-name-input')).tapReturnKey();
  await tapById(accounts.submitFooter, LONG_TIMEOUT_MS);
  await waitFor(element(by.id('hero-name-input')))
    .not.toBeVisible()
    .withTimeout(LONG_TIMEOUT_MS);
  await assertAccountNameOnList(name);
}

export async function openBudgetFormFromCommitments(): Promise<void> {
  await openCommitmentsTab();
  await tapById('home-v2-page-title', LONG_TIMEOUT_MS);
  await tapById('home-v2-page-option-commitments', LONG_TIMEOUT_MS);
  await tapById(contextualAdd.trigger);
  await tapById(contextualAdd.budget);
  await assertVisibleById(budgets.nameInput);
}

export async function selectBudgetInterval(
  interval: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY',
): Promise<void> {
  await tapById(budgets.scheduleField);
  await tapById(budgets.intervalItem(interval));
  await tapById('schedule-sheet-done');
}

const SAFE_TO_SPEND_PROJECTED_GAP_COPY = 'safe-to-spend-unlocks-copy';

export async function openSafeToSpendExplanation(options?: {
  fromDashboard?: boolean;
}): Promise<void> {
  if (!options?.fromDashboard) {
    await openDashboardTab();
  }
  const infoButton = element(by.label('Open safe-to-spend calculation info'));
  await waitFor(infoButton).toBeVisible().withTimeout(LONG_TIMEOUT_MS);

  // The dashboard shell appears before the live Safe to Spend read model is ready.
  // Its info action is deliberately disabled until those details can be explained.
  const deadline = Date.now() + LONG_TIMEOUT_MS;
  let isEnabled = false;
  while (Date.now() < deadline) {
    const attributes = await infoButton.getAttributes();
    isEnabled =
      'elements' in attributes
        ? attributes.elements.some(item => item.enabled)
        : attributes.enabled;
    if (isEnabled) break;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!isEnabled) {
    throw new Error('Safe to Spend info stayed disabled after dashboard details loaded');
  }

  await infoButton.tap();
  await assertVisibleById(SAFE_TO_SPEND_PROJECTED_GAP_COPY, LONG_TIMEOUT_MS);
}

export async function createPlannedPayment(name: string, amount: string): Promise<void> {
  await openCommitmentsTab();
  await tapById('home-v2-page-title', LONG_TIMEOUT_MS);
  await tapById('home-v2-page-option-planned-payments', LONG_TIMEOUT_MS);
  await tapById(contextualAdd.trigger);
  await tapById(contextualAdd.plannedPayment);
  await typeById(plannedPayments.heroName, name);
  await element(by.id(plannedPayments.heroName)).tapReturnKey();
  await tapById(`${plannedPayments.heroAmount}-calculator`);
  for (const key of amount) {
    await tapById(`amount-calculator-key-${key}`);
  }
  await tapById('amount-calculator-equals');
  await tapById('amount-calculator-done');
  await tapById(plannedPayments.fromAccount);
  await tapByLabel(/^Checking Account/);
  await tapById(plannedPayments.toAccount);
  await tapByText('Landlord');
  await tapById(plannedPayments.schedule);
  await tapById(plannedPayments.scheduleDay(5));
  await tapById('schedule-sheet-done');
  await tapById(plannedPayments.submitFooter);
  await assertTextVisible(name);
}
