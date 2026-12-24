/**
 * @owner mobile
 * @dataSource e2e
 * @platform mobile
 */
import { by, device, element } from 'detox';
import { assertVisibleById } from '../../actions/assertions';
import { launchOnboardedApp, relaunchPreservingData } from '../../actions/launch';
import { dashboard, tabs } from '../../screens';

jest.setTimeout(240000);

it('retains the active page on resume and recovers the seeded database after restart', async () => {
  await launchOnboardedApp({ seedProfile: 'onboarded' });
  let state = Number(process.env.FUZZ_SEED ?? 4729);
  const remaining = Object.entries(tabs);
  while (remaining.length) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const [[page, tab]] = remaining.splice(state % remaining.length, 1);
    await element(by.id(tab)).tap();
    await assertVisibleById(page + '-screen', 15000);
    await device.sendToHome();
    await device.launchApp({ newInstance: false });
    await assertVisibleById(page + '-screen', 15000);
    await element(by.id(dashboard.tab)).tap();
    await assertVisibleById(dashboard.screen, 15000);
  }
  await relaunchPreservingData();
  try {
    await assertVisibleById(dashboard.screen, 30000);
    await element(by.id(tabs.accounts)).tap();
    await assertVisibleById('accounts-screen', 15000);
  } finally {
    await device.enableSynchronization();
  }
});
