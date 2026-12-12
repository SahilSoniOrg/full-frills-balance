import assert from 'node:assert/strict';
import { by, device, element, expect, waitFor } from 'detox';
import { E2E_DEFAULT_SEED_USER_NAME } from '@/src/testing/e2eConstants';
import { assertTextVisible, assertVisibleById } from '../../actions/assertions';
import { launchOnboardedApp, relaunchPreservingData, waitForDashboard } from '../../actions/launch';
import { tapById, tapByText } from '../../actions/mobile/elementActions';
import {
  openCloudAccountFromDashboard,
  pollUntil,
  signInOnCloudAccount,
} from '../../actions/sync/cloudUiFlows';
import { getLocalSupabaseSyncEnv, SyncTestContext } from '../../actions/sync/supabaseSyncHarness';
import { LONG_TIMEOUT_MS } from '../../constants/timeouts';

jest.setTimeout(180000);

const env = getLocalSupabaseSyncEnv();
const describeSync = env ? describe : describe.skip;
const cloudName = 'Cloud Alex';
const choices = [
  { action: 'Use account name here', expected: cloudName },
  { action: 'Save local name to account', expected: E2E_DEFAULT_SEED_USER_NAME },
] as const;

describeSync('Cloud profile name choice', () => {
  let ctx: SyncTestContext | null = null;

  beforeEach(async () => {
    if (!env) return;
    ctx = await SyncTestContext.create(env, 'detox-profile', cloudName);
  });

  afterEach(async () => {
    try {
      await device.enableSynchronization();
    } catch {
      // The app may have terminated before synchronization was disabled.
    } finally {
      if (ctx) await ctx.cleanup();
      ctx = null;
    }
  });

  it.each(choices)(
    '$action persists across relaunch without publishing',
    async ({ action, expected }) => {
      const syncCtx = ctx!;
      await launchOnboardedApp({ seedProfile: 'onboarded', disableSynchronization: true });
      await waitForDashboard(LONG_TIMEOUT_MS);
      await openCloudAccountFromDashboard();
      await signInOnCloudAccount(syncCtx.email, syncCtx.password);
      await assertTextVisible(`This device: ${E2E_DEFAULT_SEED_USER_NAME}`, LONG_TIMEOUT_MS);
      await assertTextVisible(`Account: ${cloudName}`, LONG_TIMEOUT_MS);
      assert.equal(await syncCtx.cloudName(), cloudName);
      assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

      await tapByText(action, LONG_TIMEOUT_MS);
      await waitFor(element(by.text('Save local name to account')))
        .not.toExist()
        .withTimeout(LONG_TIMEOUT_MS);
      await pollUntil(
        () => syncCtx.cloudName(),
        name => name === expected,
      );
      assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

      await tapById('nav-back-button', LONG_TIMEOUT_MS);
      await tapById('settings-profile', LONG_TIMEOUT_MS);
      await waitFor(element(by.text(expected)))
        .toBeVisible()
        .withTimeout(LONG_TIMEOUT_MS);

      await relaunchPreservingData();
      await waitForDashboard(LONG_TIMEOUT_MS);
      await openCloudAccountFromDashboard();
      await assertVisibleById('cloud-account-sign-out', LONG_TIMEOUT_MS);
      await assertTextVisible('Turn on sync', LONG_TIMEOUT_MS);
      await expect(element(by.text('Use account name here'))).not.toExist();
      await expect(element(by.text('Save local name to account'))).not.toExist();
      assert.equal(await syncCtx.cloudName(), expected);
      assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

      await tapById('nav-back-button', LONG_TIMEOUT_MS);
      await tapById('settings-profile', LONG_TIMEOUT_MS);
      await waitFor(element(by.text(expected)))
        .toBeVisible()
        .withTimeout(LONG_TIMEOUT_MS);
    },
  );
});
