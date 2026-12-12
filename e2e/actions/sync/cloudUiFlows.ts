import { execFileSync } from 'node:child_process';
import { by, device, element, waitFor } from 'detox';
import { DEFAULT_TIMEOUT_MS, LONG_TIMEOUT_MS, ONBOARDING_TIMEOUT_MS } from '../../constants/timeouts';
import { accounts, contextualAdd, onboarding as setupIds } from '../../screens';
import { assertTextVisible, assertVisibleById } from '../assertions';
import {
  replaceById,
  tapById,
  tapByText,
  typeById,
  waitForEnabledById,
} from '../mobile/elementActions';
import {
  assertAccountNameOnList,
  openAccountsTab,
  openSettingsFromDrawer,
} from '../mobile/flows';

export async function settleUiTransition(ms = 600): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}

export async function openDeepLink(url: string): Promise<void> {
  if (device.getPlatform() === 'ios') {
    execFileSync('xcrun', ['simctl', 'openurl', String(device.id), url]);
    return;
  }
  await device.openURL({ url });
}

export async function createAssetAccountForSync(name: string): Promise<void> {
  await openAccountsTab();
  await waitForEnabledById(contextualAdd.trigger, LONG_TIMEOUT_MS);
  await tapById(contextualAdd.trigger);
  await settleUiTransition();
  const accountAction = element(by.label('Account'));
  await waitFor(accountAction).toBeVisible().withTimeout(DEFAULT_TIMEOUT_MS);
  await accountAction.tap();
  await settleUiTransition();
  await typeById('hero-name-input', name);
  await element(by.id('hero-name-input')).tapReturnKey();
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

export async function startCloudRestoreFromWelcome(
  userName: string,
  options: { expectPrivacySheet?: boolean; expectSignedIn?: boolean } = {},
): Promise<void> {
  const nameInput = element(by.id(setupIds.nameInput));
  await waitFor(nameInput).toBeVisible().withTimeout(ONBOARDING_TIMEOUT_MS);
  await nameInput.replaceText(userName);
  const restoreButton = element(by.id('onboarding-cloud-restore-button'));
  try {
    await waitFor(restoreButton).toBeVisible().withTimeout(5000);
    await restoreButton.tap();
  } catch {
    await element(by.id('onboarding-welcome-scroll')).scroll(250, 'down');
    await waitFor(restoreButton)
      .toBeVisible()
      .withTimeout(5000);
    await restoreButton.tap();
  }
  if (options.expectPrivacySheet !== false) {
    await acknowledgePrivacySheet();
  }
  await assertVisibleById(
    options.expectSignedIn ? 'cloud-account-sign-out' : 'cloud-auth-email-input',
    LONG_TIMEOUT_MS,
  );
}

export async function signInOnCloudAccount(email: string, password: string): Promise<void> {
  await assertVisibleById('cloud-auth-email-input', LONG_TIMEOUT_MS);
  await replaceById('cloud-auth-email-input', email);
  await replaceById('cloud-auth-password-input', password);
  await element(by.id('cloud-auth-password-input')).tapReturnKey();
  try {
    await waitFor(element(by.id('cloud-account-sign-out')))
      .toBeVisible()
      .withTimeout(8000);
  } catch {
    await tapById('cloud-auth-submit');
    await waitFor(element(by.id('cloud-account-sign-out')))
      .toBeVisible()
      .withTimeout(LONG_TIMEOUT_MS);
  }
}

export async function openSpaceSettingsFromDashboard(): Promise<void> {
  await openSettingsFromDrawer();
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
    await tapById('nav-back-button', LONG_TIMEOUT_MS);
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

export async function renameActiveWorkplaceInSpaceSettings(newName: string): Promise<void> {
  await tapByText(/Rename this .* or change its icon/, LONG_TIMEOUT_MS);
  await assertVisibleById('workplace-editor-name-input', DEFAULT_TIMEOUT_MS);
  await replaceById('workplace-editor-name-input', newName);
  await tapById('workplace-editor-save-button', DEFAULT_TIMEOUT_MS);
  await waitFor(element(by.id('workplace-editor-name-input')))
    .not.toBeVisible()
    .withTimeout(DEFAULT_TIMEOUT_MS);
  await assertTextVisible(newName, DEFAULT_TIMEOUT_MS);
}

export async function confirmTypedDialog(confirmationValue: string): Promise<void> {
  await assertVisibleById('confirmation-value-input', DEFAULT_TIMEOUT_MS);
  await settleUiTransition();
  await replaceById('confirmation-value-input', confirmationValue);
  await element(by.id('confirmation-value-input')).tapReturnKey();
  await settleUiTransition();
  await tapById('confirmation-primary-action', DEFAULT_TIMEOUT_MS);
}

export async function cancelConfirmDialog(): Promise<void> {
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
