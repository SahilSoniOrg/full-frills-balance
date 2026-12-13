import assert from 'node:assert/strict';
import { by, device, element, expect, waitFor } from 'detox';
import { assertTextVisible, assertVisibleById } from '../../actions/assertions';
import {
  launchFreshApp,
  launchOnboardedApp,
  relaunchPreservingData,
  waitForDashboard,
} from '../../actions/launch';
import { replaceById, tapById, tapByText } from '../../actions/mobile/elementActions';
import {
  assertAccountNameOnList,
  openAccountsTab,
  openDashboardTab,
} from '../../actions/mobile/flows';
import {
  cancelConfirmDialog,
  confirmTypedDialog,
  createAssetAccountForSync,
  navigateBack,
  openCloudAccountFromDashboard,
  openDeepLink,
  openSpaceSettingsFromDashboard,
  pollUntil,
  renameActiveWorkplaceInSpaceSettings,
  setSyncModeOnSpaceSettings,
  settleUiTransition,
  signInOnCloudAccount,
  startCloudRestoreFromWelcome,
  tapSyncNowOnSpaceSettings,
} from '../../actions/sync/cloudUiFlows';
import { getLocalSupabaseSyncEnv, SyncTestContext } from '../../actions/sync/supabaseSyncHarness';
import {
  DEFAULT_TIMEOUT_MS,
  LONG_TIMEOUT_MS,
  ONBOARDING_TIMEOUT_MS,
} from '../../constants/timeouts';
import { onboarding as setupIds, tabs } from '../../screens';
import { E2E_DEFAULT_WORKPLACE_LABEL } from '@/src/testing/e2eConstants';

jest.setTimeout(360000);

const supabaseEnv = getLocalSupabaseSyncEnv();
const describeSync = supabaseEnv ? describe : describe.skip;

async function waitForRegisteredEmptySetup(): Promise<void> {
  const conflict = element(by.text('Setup is already in progress'));
  try {
    await waitFor(element(by.text('Choose your main currency')))
      .toBeVisible()
      .withTimeout(ONBOARDING_TIMEOUT_MS);
  } catch (error) {
    await expect(conflict).not.toBeVisible();
    throw error;
  }
  await expect(conflict).not.toBeVisible();
}

describeSync('Workplace cloud sync UX journeys', () => {
  let ctx: SyncTestContext | null = null;

  beforeEach(async () => {
    if (!supabaseEnv) return;
    ctx = await SyncTestContext.create(supabaseEnv, 'ios-detox-sync');
  });

  afterEach(async () => {
    try {
      await device.enableSynchronization();
    } catch {
      // Ignore if app already terminated.
    }
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  it('opts in from Space settings after sign-in, honors disclosure cancel, and publishes on confirm', async () => {
    const syncCtx = ctx!;
    await launchOnboardedApp({ seedProfile: 'onboarded', disableSynchronization: true });

    await openSpaceSettingsFromDashboard();
    await tapById('workplace-enable-cloud-sync-button', DEFAULT_TIMEOUT_MS);

    await signInOnCloudAccount(syncCtx.email, syncCtx.password);

    // Sign-in alone must never upload local spaces.
    assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

    // Sign-in started from Space settings must continue directly to that space's disclosure.
    await assertVisibleById('publish-disclosure-sheet', DEFAULT_TIMEOUT_MS);
    await settleUiTransition();
    await assertTextVisible(E2E_DEFAULT_WORKPLACE_LABEL, DEFAULT_TIMEOUT_MS);
    await tapById('publish-disclosure-cancel', DEFAULT_TIMEOUT_MS);
    await waitFor(element(by.id('publish-disclosure-sheet')))
      .not.toBeVisible()
      .withTimeout(DEFAULT_TIMEOUT_MS);
    assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

    await tapByText('Turn on sync', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('publish-disclosure-sheet', DEFAULT_TIMEOUT_MS);
    await settleUiTransition();
    await tapById('publish-disclosure-confirm', DEFAULT_TIMEOUT_MS);
    await waitFor(element(by.id('publish-disclosure-sheet')))
      .not.toBeVisible()
      .withTimeout(LONG_TIMEOUT_MS);

    const cloudSpaces = await pollUntil(
      () => syncCtx.listCloudWorkplaces(),
      list => list.length === 1,
      30000,
    );
    assert.equal(cloudSpaces[0].name, E2E_DEFAULT_WORKPLACE_LABEL);

    const snapshot = await syncCtx.getSnapshot(cloudSpaces[0].workplaceId);
    assert.equal(
      snapshot.records.some(r => r.recordKey.startsWith('workplace:')),
      true,
    );
  });

  it('restores a cloud space on a fresh install and survives relaunch without restarting setup', async () => {
    const syncCtx = ctx!;
    const seeded = await syncCtx.seedCloudWorkplace({
      name: 'QA Restore Books',
      currencyCode: 'INR',
      accountName: 'Cloud Checking',
      journalDescription: 'Cloud Coffee',
      amount: 250,
    });

    await launchFreshApp({ disableSynchronization: true });
    await startCloudRestoreFromWelcome();
    await signInOnCloudAccount(syncCtx.email, syncCtx.password);

    await assertTextVisible('QA Restore Books', DEFAULT_TIMEOUT_MS);
    await tapById(`cloud-workplace-download-${seeded.workplaceId}`, LONG_TIMEOUT_MS);

    await waitForDashboard(LONG_TIMEOUT_MS);
    await openAccountsTab();
    await assertAccountNameOnList('Cloud Checking');

    await tapById(tabs.activity, DEFAULT_TIMEOUT_MS);
    await assertTextVisible('Cloud Coffee', DEFAULT_TIMEOUT_MS);

    await relaunchPreservingData();
    await waitForDashboard(LONG_TIMEOUT_MS);
    await expect(element(by.id(setupIds.nameInput))).not.toExist();
  });

  it('exchanges edits bidirectionally, queues offline edits when sync is off, and resolves conflicts', async () => {
    const syncCtx = ctx!;
    const seeded = await syncCtx.seedCloudWorkplace({
      name: 'QA Bidirectional Books',
      currencyCode: 'INR',
      accountName: 'Cloud Checking',
      journalDescription: 'Initial Seed Expense',
      amount: 180,
    });

    await launchFreshApp({ disableSynchronization: true });
    await startCloudRestoreFromWelcome();
    await signInOnCloudAccount(syncCtx.email, syncCtx.password);
    await tapById(`cloud-workplace-download-${seeded.workplaceId}`, LONG_TIMEOUT_MS);
    await waitForDashboard(LONG_TIMEOUT_MS);

    // Device A creates an account and syncs to cloud.
    await createAssetAccountForSync('iOS Synced Wallet');
    await openDashboardTab();
    await openSpaceSettingsFromDashboard();
    await tapSyncNowOnSpaceSettings();

    await pollUntil(
      () => syncCtx.pullChanges(seeded.workplaceId, 0),
      pulled => pulled.records.some(r => r.payload?.name === 'iOS Synced Wallet'),
      30000,
    );

    // Device B pushes a new account; Device A syncs and sees it in Accounts.
    await syncCtx.createAccountFromDeviceB({
      workplaceId: seeded.workplaceId,
      accountName: 'Device B Vault',
      currencyCode: 'INR',
    });
    await tapSyncNowOnSpaceSettings();
    await navigateBack(2);
    await openAccountsTab();
    await assertAccountNameOnList('Device B Vault');

    // Offline queueing: turn sync off on Device A, create an account, confirm cloud has not received it.
    await openDashboardTab();
    await openSpaceSettingsFromDashboard();
    await setSyncModeOnSpaceSettings('off');
    await navigateBack(2);

    await createAssetAccountForSync('Offline Queued Cash');
    const preResume = await syncCtx.pullChanges(seeded.workplaceId, 0);
    assert.equal(
      preResume.records.some(r => r.payload?.name === 'Offline Queued Cash'),
      false,
    );

    // Resume sync: queued edit reaches cloud.
    await openDashboardTab();
    await openSpaceSettingsFromDashboard();
    await setSyncModeOnSpaceSettings('automatic');

    await pollUntil(
      () => syncCtx.pullChanges(seeded.workplaceId, 0),
      pulled => pulled.records.some(r => r.payload?.name === 'Offline Queued Cash'),
      30000,
    );

    // Conflict: turn sync off on Device A, rename space locally, while Device B renames on cloud.
    await setSyncModeOnSpaceSettings('off');
    await renameActiveWorkplaceInSpaceSettings(seeded.workplaceId, 'Local Conflict Name');

    const snapshot = await syncCtx.getSnapshot(seeded.workplaceId);
    const workplaceRecord = snapshot.records.find(
      r => r.recordKey === `workplace:${seeded.workplaceId}`,
    );
    if (!workplaceRecord?.payload) {
      throw new Error('Expected workplace record in snapshot');
    }
    assert.equal(
      workplaceRecord.payload.name,
      'QA Bidirectional Books',
      'Sync off must keep the local rename out of the cloud until sync resumes',
    );
    await syncCtx.updateWorkplaceNameFromDeviceB({
      workplaceId: seeded.workplaceId,
      newName: 'Cloud Conflict Name',
      baseRevision: workplaceRecord.revision,
      existingPayload: workplaceRecord.payload,
    });

    await setSyncModeOnSpaceSettings('automatic');

    await waitFor(element(by.label('Review sync issues, 1 sync issue needs review')))
      .toBeVisible()
      .withTimeout(30000);
    await tapById('workplace-review-sync-conflicts', DEFAULT_TIMEOUT_MS);
    await waitFor(element(by.id('sync-conflicts-scope-summary')))
      .toHaveText('1 sync issue in Cloud Conflict Name')
      .withTimeout(DEFAULT_TIMEOUT_MS);
    await tapByText('Keep mine', DEFAULT_TIMEOUT_MS);

    await pollUntil(
      () => syncCtx.pullChanges(seeded.workplaceId, 0),
      pulled =>
        pulled.records.some(
          r =>
            r.recordKey === `workplace:${seeded.workplaceId}` &&
            r.payload?.name === 'Local Conflict Name',
        ),
      30000,
    );
  });

  it('warns about pending edits on Remove from this Device and preserves local copy on cancel', async () => {
    const syncCtx = ctx!;
    const seeded = await syncCtx.seedCloudWorkplace({
      name: 'QA Remove Device Books',
      currencyCode: 'INR',
      accountName: 'Cloud Checking',
    });

    await launchFreshApp({ disableSynchronization: true });
    await startCloudRestoreFromWelcome();
    await signInOnCloudAccount(syncCtx.email, syncCtx.password);
    await tapById(`cloud-workplace-download-${seeded.workplaceId}`, LONG_TIMEOUT_MS);
    await waitForDashboard(LONG_TIMEOUT_MS);

    await openSpaceSettingsFromDashboard();
    await setSyncModeOnSpaceSettings('off');
    await renameActiveWorkplaceInSpaceSettings(seeded.workplaceId, 'Local Unsynced Books');

    await tapByText('Remove from this Device', DEFAULT_TIMEOUT_MS);
    await assertTextVisible(/.*pending edit.*/i, DEFAULT_TIMEOUT_MS);
    await cancelConfirmDialog();
    await assertTextVisible('Local Unsynced Books', DEFAULT_TIMEOUT_MS);

    await tapByText('Remove from this Device', DEFAULT_TIMEOUT_MS);
    await confirmTypedDialog('Local Unsynced Books');
    await waitFor(element(by.text('Space removed from this device. Cloud copy remains available.')))
      .toBeVisible()
      .withTimeout(DEFAULT_TIMEOUT_MS);

    // Removing the only local space returns to Setup while preserving the cloud copy.
    await waitForRegisteredEmptySetup();
    const cloudSpaces = await syncCtx.listCloudWorkplaces();
    assert.equal(
      cloudSpaces.some(w => w.workplaceId === seeded.workplaceId),
      true,
    );
  });

  it('reviews unsynced work on Sign Out and keeps local-only spaces untouched', async () => {
    const syncCtx = ctx!;
    const seeded = await syncCtx.seedCloudWorkplace({
      name: 'QA Cloud Signed Space',
      currencyCode: 'INR',
      accountName: 'Cloud Checking',
    });

    await launchOnboardedApp({ seedProfile: 'onboarded', disableSynchronization: true });
    await openCloudAccountFromDashboard();
    await signInOnCloudAccount(syncCtx.email, syncCtx.password);

    await tapById(`cloud-workplace-download-${seeded.workplaceId}`, LONG_TIMEOUT_MS);
    await waitFor(element(by.id(`cloud-workplace-download-${seeded.workplaceId}`)))
      .not.toExist()
      .withTimeout(LONG_TIMEOUT_MS);
    await assertTextVisible('QA Cloud Signed Space', DEFAULT_TIMEOUT_MS);

    // Open downloaded space to queue an offline edit on it.
    await tapById(`cloud-workplace-open-${seeded.workplaceId}`, DEFAULT_TIMEOUT_MS);
    await assertVisibleById('workplace-sync-mode-control', DEFAULT_TIMEOUT_MS);
    await setSyncModeOnSpaceSettings('off');
    await renameActiveWorkplaceInSpaceSettings(seeded.workplaceId, 'Queued Cloud Space');

    // Return to Cloud Account (previous screen on stack) and inspect Sign Out review.
    await navigateBack(1);
    await tapById('cloud-account-sign-out', DEFAULT_TIMEOUT_MS);

    await assertVisibleById('cloud-sign-out-review', DEFAULT_TIMEOUT_MS);
    await settleUiTransition();
    await assertVisibleById('sign-out-local-preserved-notice', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('sign-out-unsynced-warning', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('sign-out-pending-edits-count', DEFAULT_TIMEOUT_MS);

    await tapById('sign-out-cancel-button', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('cloud-account-sign-out', DEFAULT_TIMEOUT_MS);
    await waitFor(element(by.id('cloud-sign-out-review')))
      .not.toExist()
      .withTimeout(DEFAULT_TIMEOUT_MS);

    await tapById('cloud-account-sign-out', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('sign-out-type-confirm-input', DEFAULT_TIMEOUT_MS);
    await settleUiTransition();
    const confirmation = element(by.id('sign-out-type-confirm-input'));
    await confirmation.replaceText('SIGN OUT');
    await expect(confirmation).toHaveText('SIGN OUT');
    if (device.getPlatform() === 'ios') await confirmation.tapReturnKey();
    await settleUiTransition();
    await tapById('sign-out-confirm-button', DEFAULT_TIMEOUT_MS);
    await waitForDashboard(LONG_TIMEOUT_MS);
    await relaunchPreservingData();
    await waitForDashboard(LONG_TIMEOUT_MS);
    await openCloudAccountFromDashboard();
    await assertVisibleById('cloud-auth-email-input', LONG_TIMEOUT_MS);

    // Confirm local-only space survived sign-out.
    await navigateBack(1);
    await tapById('settings-current-workplace', DEFAULT_TIMEOUT_MS);
    await assertTextVisible(E2E_DEFAULT_WORKPLACE_LABEL, DEFAULT_TIMEOUT_MS);
  });

  it('surfaces pending cloud deletion and restores from Space settings and Cloud Account', async () => {
    const syncCtx = ctx!;
    const seeded = await syncCtx.seedCloudWorkplace({
      name: 'QA Deletion Books',
      currencyCode: 'INR',
      accountName: 'Cloud Checking',
    });

    await launchFreshApp({ disableSynchronization: true });
    await startCloudRestoreFromWelcome();
    await signInOnCloudAccount(syncCtx.email, syncCtx.password);
    await tapById(`cloud-workplace-download-${seeded.workplaceId}`, LONG_TIMEOUT_MS);
    await waitForDashboard(LONG_TIMEOUT_MS);

    // Device B schedules deletion; Device A refreshes status and restores.
    await syncCtx.requestDeletion(seeded.workplaceId);
    await openSpaceSettingsFromDashboard();
    await tapSyncNowOnSpaceSettings();
    await assertVisibleById('workplace-deletion-pending-card', LONG_TIMEOUT_MS);
    await tapById('workplace-restore-cloud-button', DEFAULT_TIMEOUT_MS);
    await waitFor(element(by.id('workplace-deletion-pending-card')))
      .not.toExist()
      .withTimeout(LONG_TIMEOUT_MS);

    const restoredList = await syncCtx.listCloudWorkplaces();
    assert.equal(
      restoredList.find(w => w.workplaceId === seeded.workplaceId)?.lifecycleStatus,
      'active',
    );

    // Now request cloud deletion from iOS Space settings and restore via Cloud Account.
    await tapByText('Delete from cloud and this Device', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('workplace-cloud-delete-review', DEFAULT_TIMEOUT_MS);
    await settleUiTransition();
    await element(by.id('cloud-delete-type-confirm-input')).replaceText('QA Deletion Books');
    await element(by.id('cloud-delete-type-confirm-input')).tapReturnKey();
    await settleUiTransition();
    await tapById('cloud-delete-confirm-button', DEFAULT_TIMEOUT_MS);

    await waitForRegisteredEmptySetup();
    await settleUiTransition(1000);
    await tapByText('Sign in & restore from Cloud', DEFAULT_TIMEOUT_MS);
    await assertVisibleById('cloud-account-sign-out', LONG_TIMEOUT_MS);

    await assertVisibleById(
      `cloud-workplace-pending-deletion-${seeded.workplaceId}`,
      DEFAULT_TIMEOUT_MS,
    );
    await tapById(`cloud-workplace-restore-${seeded.workplaceId}`, DEFAULT_TIMEOUT_MS);
    await assertVisibleById(`cloud-workplace-download-${seeded.workplaceId}`, LONG_TIMEOUT_MS);
  });

  it('handles expired and valid password recovery deep links end to end', async () => {
    const syncCtx = ctx!;
    await launchOnboardedApp({ seedProfile: 'onboarded', disableSynchronization: true });
    await waitForDashboard(LONG_TIMEOUT_MS);

    // Expired/error recovery link displays recovery guidance and exits cleanly.
    await openDeepLink('fullfrillsbalance://reset-password#error_description=Link+has+expired');
    await settleUiTransition();
    await assertVisibleById('reset-password-error-continue', DEFAULT_TIMEOUT_MS);
    await tapById('reset-password-error-continue', DEFAULT_TIMEOUT_MS);
    await waitForDashboard(LONG_TIMEOUT_MS);

    // Valid GoTrue recovery link updates the password and allows sign-in.
    const recoveryUrl = await syncCtx.resolveRecoveryDeepLink();
    await openDeepLink(recoveryUrl);
    await assertVisibleById('reset-password-input', LONG_TIMEOUT_MS);
    const nextPassword = 'NewSyncPassword123!';
    await replaceById('reset-password-input', nextPassword);
    await element(by.id('reset-password-input')).tapReturnKey();
    await tapById('reset-password-save', DEFAULT_TIMEOUT_MS);

    await assertVisibleById('reset-password-success', LONG_TIMEOUT_MS);
    await tapById('reset-password-continue', DEFAULT_TIMEOUT_MS);
    await waitForDashboard(LONG_TIMEOUT_MS);

    await syncCtx.verifyPasswordWorks(nextPassword);
  });
});
