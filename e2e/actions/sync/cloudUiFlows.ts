import { execFileSync } from 'node:child_process';
import { by, device, element, expect, system, waitFor } from 'detox';
import {
  DEFAULT_TIMEOUT_MS,
  LONG_TIMEOUT_MS,
  ONBOARDING_TIMEOUT_MS,
} from '../../constants/timeouts';
import {
  accounts,
  contextualAdd,
  dashboard,
  navigation,
  onboarding as setupIds,
} from '../../screens';
import { assertTextVisible, assertVisibleById } from '../assertions';
import { tapById, tapByText, typeById, waitForEnabledById } from '../mobile/elementActions';
import { assertAccountNameOnList, openAccountsTab, openSettingsFromDrawer } from '../mobile/flows';

export async function settleUiTransition(ms = 600): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

export async function openDeepLink(url: string): Promise<void> {
  if (device.getPlatform() === 'ios') {
    execFileSync('xcrun', ['simctl', 'openurl', String(device.id), url]);
    await settleUiTransition();
    const open = system.element(by.system.label('Open'));
    try {
      await expect(open).toExist();
    } catch {
      return;
    }
    await open.tap();
    return;
  }
  await device.openURL({ url });
}

export async function createAssetAccountForSync(name: string): Promise<void> {
  await openAccountsTab();
  await waitForEnabledById(contextualAdd.trigger, LONG_TIMEOUT_MS);
  await tapById(contextualAdd.trigger);
  await settleUiTransition();
  await tapById(contextualAdd.account, DEFAULT_TIMEOUT_MS);
  await settleUiTransition();
  await typeById('hero-name-input', name);
  await element(by.id('hero-name-input')).tapReturnKey();
  await settleUiTransition();
  await waitForEnabledById(accounts.submitFooter, LONG_TIMEOUT_MS);
  await tapById(accounts.submitFooter, LONG_TIMEOUT_MS);
  await waitFor(element(by.id('hero-name-input')))
    .not.toBeVisible()
    .withTimeout(LONG_TIMEOUT_MS);
  await assertAccountNameOnList(name);
}

export async function acknowledgePrivacySheet(): Promise<void> {
  await waitFor(element(by.id('privacy-acknowledgement-scroll')))
    .toExist()
    .withTimeout(ONBOARDING_TIMEOUT_MS);
  const fullPolicyButton = element(by.id('privacy-acknowledgement-full-policy-button'));
  try {
    await waitFor(fullPolicyButton).toBeVisible().withTimeout(5000);
  } catch {
    await waitFor(fullPolicyButton)
      .toBeVisible()
      .whileElement(by.id('privacy-acknowledgement-scroll'))
      .scroll(250, 'down');
  }
  await tapById('privacy-acknowledgement-continue-button', ONBOARDING_TIMEOUT_MS);
  await waitFor(fullPolicyButton).not.toExist().withTimeout(10000);
}

export async function startCloudRestoreFromWelcome(): Promise<void> {
  const nameInput = element(by.id(setupIds.nameInput));
  await waitFor(nameInput).toBeVisible().withTimeout(ONBOARDING_TIMEOUT_MS);
  const restoreButton = element(by.id('onboarding-cloud-restore-button'));
  try {
    await waitFor(restoreButton).toBeVisible().withTimeout(5000);
    await restoreButton.tap();
  } catch {
    await element(by.id('onboarding-welcome-scroll')).scroll(250, 'down');
    await waitFor(restoreButton).toBeVisible().withTimeout(5000);
    await restoreButton.tap();
  }
  await acknowledgePrivacySheet();
  await assertVisibleById('cloud-auth-email-input', LONG_TIMEOUT_MS);
}

export async function signInOnCloudAccount(email: string, password: string): Promise<void> {
  await assertVisibleById('cloud-auth-email-input', LONG_TIMEOUT_MS);
  await element(by.id('cloud-auth-email-input')).replaceText(email);
  await element(by.id('cloud-auth-email-input')).tapReturnKey();
  const passwordField = element(by.id('cloud-auth-password-input'));
  await waitFor(passwordField)
    .toBeVisible()
    .whileElement(by.id('settings-scroll'))
    .scroll(160, 'down');
  await passwordField.replaceText(password);
  await passwordField.tapReturnKey();
  await waitFor(element(by.id('cloud-account-sign-out')))
    .toExist()
    .withTimeout(DEFAULT_TIMEOUT_MS);
}

export async function openSpaceSettingsFromDashboard(): Promise<void> {
  if (device.getPlatform() === 'android') {
    await element(by.id(dashboard.screen)).swipe('right', 'slow', 0.7, 0.15, 0.6);
    await tapById(navigation.allSettings, LONG_TIMEOUT_MS);
  } else {
    await openSettingsFromDrawer();
  }
  await tapById('settings-current-workplace', LONG_TIMEOUT_MS);
  await assertVisibleById('settings-scroll', LONG_TIMEOUT_MS);
}

export async function openCloudAccountFromDashboard(): Promise<void> {
  await openSettingsFromDrawer();
  await tapById('settings-cloud-account', LONG_TIMEOUT_MS);
  await assertVisibleById('settings-scroll', LONG_TIMEOUT_MS);
}

export async function navigateBack(times = 1): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await settleUiTransition();
    if (device.getPlatform() === 'android') await device.pressBack();
    else await tapById('nav-back-button', LONG_TIMEOUT_MS);
  }
}

export async function setSyncModeOnSpaceSettings(mode: 'automatic' | 'off'): Promise<void> {
  await settleUiTransition(900);
  await tapById(`workplace-sync-mode-control-item-${mode}`, LONG_TIMEOUT_MS);
  await assertTextVisible(
    mode === 'off'
      ? 'Stops uploads and downloads on this device. Offline edits stay queued.'
      : 'Uploads and downloads changes automatically on this device.',
    LONG_TIMEOUT_MS,
  );
}

export async function tapSyncNowOnSpaceSettings(): Promise<void> {
  await tapById('workplace-sync-retry-button', LONG_TIMEOUT_MS);
}

export async function renameActiveWorkplaceInSpaceSettings(
  workplaceId: string,
  newName: string,
): Promise<void> {
  await waitFor(element(by.text('Sync turned off on this device. Offline edits stay queued.')))
    .not.toBeVisible()
    .withTimeout(DEFAULT_TIMEOUT_MS);
  await tapById(`workplace-edit-${workplaceId}`);
  const name = element(by.id('workplace-editor-name-input'));
  await waitFor(name).toBeVisible().withTimeout(DEFAULT_TIMEOUT_MS);
  await settleUiTransition();
  await name.replaceText(newName);
  await name.tapReturnKey();
  await settleUiTransition();
  await tapById('workplace-editor-save-button', DEFAULT_TIMEOUT_MS);
  await waitFor(element(by.id('workplace-editor-name-input')))
    .not.toBeVisible()
    .withTimeout(DEFAULT_TIMEOUT_MS);
  await assertTextVisible(newName, DEFAULT_TIMEOUT_MS);
}

export async function confirmTypedDialog(confirmationValue: string): Promise<void> {
  await assertVisibleById('confirmation-value-input', DEFAULT_TIMEOUT_MS);
  await settleUiTransition();
  await element(by.id('confirmation-value-input')).replaceText(confirmationValue);
  await element(by.id('confirmation-value-input')).tapReturnKey();
  await settleUiTransition();
  await tapById('confirmation-primary-action', DEFAULT_TIMEOUT_MS);
}

export async function cancelConfirmDialog(): Promise<void> {
  await element(by.id('confirmation-value-input')).tapReturnKey();
  await tapByText('Cancel', DEFAULT_TIMEOUT_MS);
}

export async function pollUntil<T>(
  check: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 30000,
  intervalMs = 500,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (predicate(value)) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  if (lastError) throw lastError;
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}
