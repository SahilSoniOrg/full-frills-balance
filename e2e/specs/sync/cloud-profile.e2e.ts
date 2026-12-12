import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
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
    const url = new URL(env.url);
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.origin !== env.url.replace(/\/$/, '')
    ) {
      throw new Error('Cloud profile tests require a loopback Supabase origin');
    }
    ctx = await SyncTestContext.create(env, 'ios-detox-profile');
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

  it.each(choices)('$action persists across relaunch without publishing', async ({
    action,
    expected,
  }) => {
    const syncCtx = ctx!;
    const admin = createClient(env!.url, env!.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const seeded = await admin.auth.admin.updateUserById(syncCtx.userId, {
      user_metadata: { display_name: cloudName },
    });
    if (seeded.error) throw seeded.error;
    const readCloudName = async () => {
      const { data, error } = await admin.auth.admin.getUserById(syncCtx.userId);
      if (error) throw error;
      return data.user.user_metadata.display_name;
    };

    await launchOnboardedApp({ seedProfile: 'onboarded', disableSynchronization: true });
    await waitForDashboard(LONG_TIMEOUT_MS);
    await openCloudAccountFromDashboard();
    await signInOnCloudAccount(syncCtx.email, syncCtx.password);
    await assertTextVisible(`This device: ${E2E_DEFAULT_SEED_USER_NAME}`, LONG_TIMEOUT_MS);
    await assertTextVisible(`Account: ${cloudName}`, LONG_TIMEOUT_MS);
    assert.equal(await readCloudName(), cloudName);
    assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

    await tapByText(action, LONG_TIMEOUT_MS);
    await waitFor(element(by.text('Save local name to account')))
      .not.toExist()
      .withTimeout(LONG_TIMEOUT_MS);
    await pollUntil(readCloudName, name => name === expected);
    assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

    await tapById('nav-back-button', LONG_TIMEOUT_MS);
    await tapById('settings-profile', LONG_TIMEOUT_MS);
    await waitFor(element(by.text(expected))).toBeVisible().withTimeout(LONG_TIMEOUT_MS);

    await relaunchPreservingData();
    await waitForDashboard(LONG_TIMEOUT_MS);
    await openCloudAccountFromDashboard();
    await assertVisibleById('cloud-account-sign-out', LONG_TIMEOUT_MS);
    await assertTextVisible('Publish', LONG_TIMEOUT_MS);
    await expect(element(by.text('Use account name here'))).not.toExist();
    await expect(element(by.text('Save local name to account'))).not.toExist();
    assert.equal(await readCloudName(), expected);
    assert.deepEqual(await syncCtx.listCloudWorkplaces(), []);

    await tapById('nav-back-button', LONG_TIMEOUT_MS);
    await tapById('settings-profile', LONG_TIMEOUT_MS);
    await waitFor(element(by.text(expected))).toBeVisible().withTimeout(LONG_TIMEOUT_MS);
  });
});
