import { expect, test } from '@playwright/test';
import { E2E_AUTH_TOKEN } from '../../../src/testing/e2eConstants';
import { dashboard, tabs } from '../../screens';

test.use({ viewport: { width: 390, height: 844 } });
test('explores seeded navigation, recovers after reload and dismisses account sheets', async ({
  page,
}, info) => {
  const seed = Number(process.env.FUZZ_SEED ?? 4729);
  let state = seed;
  function pick<T>(items: T[]) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return items[state % items.length];
  }
  const errors: string[] = [];
  const trace: string[] = [];
  const discovered: Record<string, string[]> = {};
  const heap: number[] = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('crash', () => errors.push('renderer crash'));
  const client = await page.context().newCDPSession(page);
  async function inspect() {
    const path = new URL(page.url()).pathname;
    const ids = await page
      .locator('[data-testid]:visible')
      .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')!));
    discovered[path] = [...new Set([...(discovered[path] ?? []), ...ids])];
    expect(errors).toEqual([]);
    return ids;
  }
  async function click(id: string) {
    trace.push(id);
    await page.getByTestId(id).filter({ visible: true }).first().click({ timeout: 10000 });
  }
  try {
    const params = new URLSearchParams({
      e2eAuth: E2E_AUTH_TOKEN,
      e2eReset: '1',
      e2eSeedProfile: 'onboarded',
    });
    await page.goto('/?' + params);
    await expect(page.getByTestId(dashboard.screen)).toBeVisible({ timeout: 120000 });
    const safe = [dashboard.tab, ...Object.values(tabs)];
    let current: string = dashboard.tab;
    for (let cycle = 0; cycle < 3; cycle++) {
      const pending = new Set<string>(Object.values(tabs));
      while (pending.size) {
        const ids = await inspect();
        const choices = safe.filter(id => pending.has(id) && ids.includes(id));
        expect(choices.length).toBeGreaterThan(0);
        current = pick(choices);
        await click(current);
        await expect(page.getByTestId(current)).toHaveAttribute('aria-current', 'page');
        pending.delete(current);
      }
      await click(dashboard.tab);
      await expect(page.getByTestId(dashboard.tab)).toHaveAttribute('aria-current', 'page');
      await client.send('HeapProfiler.collectGarbage');
      heap.push((await client.send('Runtime.getHeapUsage')).usedSize);
    }
    expect(heap[2] - heap[0]).toBeLessThan(32 * 1024 * 1024);
    await page.goto('/account-creation');
    const input = page.getByTestId('hero-name-input');
    await input.fill('Review ' + seed);
    for (const field of ['account-type', 'account-subtype']) {
      await click(field);
      await expect(page.getByTestId(field + '-close')).toBeVisible();
      await inspect();
      await click(field + '-close');
      await expect(page.getByTestId(field + '-close')).toBeHidden();
      await expect(input).toHaveValue('Review ' + seed);
    }
    await page.goto('/accounts');
    await page.reload();
    await expect(page.getByText('Cash', { exact: true }).first()).toBeVisible();
    await inspect();
  } finally {
    await info.attach('exploration', {
      contentType: 'application/json',
      body: JSON.stringify({ seed, trace, discovered, heap, errors }),
    });
  }
});

test('saves one category across a reload and keeps it separate from accounts', async ({ page }) => {
  const params = new URLSearchParams({
    e2eAuth: E2E_AUTH_TOKEN,
    e2eReset: '1',
    e2eSeedProfile: 'onboarded',
  });
  await page.goto('/?' + params);
  await expect(page.getByTestId(dashboard.screen)).toBeVisible({ timeout: 120000 });
  await page.goto('/category-creation');
  await expect(page.getByTestId('category-type')).toBeVisible();
  const name = 'Audit category';
  await page.getByTestId('hero-name-input').fill(name);
  await page.getByTestId('submit-footer-button').click();
  await expect(page.getByTestId('hero-name-input')).toBeHidden();
  await page.getByTestId(tabs.accounts).click();
  await page.getByRole('tab', { name: 'Categories', exact: true }).click();
  const saved = page.getByTestId('categories-screen').getByText(name, { exact: true });
  await expect(saved).toBeVisible();
  await page.getByRole('tab', { name: 'Accounts', exact: true }).click();
  const accounts = page.getByTestId('accounts-screen');
  await expect(accounts.getByText('Cash', { exact: true })).toBeVisible();
  await expect(accounts.getByText(name, { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Categories', exact: true }).click();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(saved).toBeVisible();
});

test('persists the appearance preference across a page reload', async ({ page }) => {
  const params = new URLSearchParams({
    e2eAuth: E2E_AUTH_TOKEN,
    e2eReset: '1',
    e2eSeedProfile: 'onboarded',
  });
  await page.goto('/?' + params);
  await expect(page.getByTestId(dashboard.screen)).toBeVisible({ timeout: 120000 });
  await page.goto('/appearance-settings');
  const toggle = page.getByTestId('settings-reduce-motion-toggle');
  await expect(toggle).toHaveAttribute('aria-checked', /^(true|false)$/);
  const next = (await toggle.getAttribute('aria-checked')) === 'true' ? 'false' : 'true';
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', next);
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-checked', next);
});

// Only follow local navigation rows. Discovery never authorizes an arbitrary destructive press.
test('discovers settings destinations and verifies each round trip', async ({ page }, info) => {
  const paths: Record<string, string> = {
    'settings-profile': 'personalization-settings',
    'settings-devices': 'device-settings',
    'settings-manage-spaces': 'manage-spaces',
    'settings-current-workplace': 'workplace-management',
    'settings-capture-review': 'transaction-capture',
    'settings-spending-reminders': 'notification-settings',
    'settings-appearance': 'appearance-settings',
    'settings-privacy-security': 'privacy-security-settings',
    'settings-data-management': 'data-management-settings',
    'settings-maintenance': 'maintenance-settings',
    'settings-about-support': 'about-support-settings',
  };
  const params = new URLSearchParams({
    e2eAuth: E2E_AUTH_TOKEN,
    e2eReset: '1',
    e2eSeedProfile: 'onboarded',
  });
  const errors: string[] = [];
  const reached: Record<string, string[]> = {};
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/?' + params);
  await expect(page.getByTestId(dashboard.screen)).toBeVisible({ timeout: 120000 });
  await page.goto('/settings');
  const hub = page.getByTestId('settings-search-input');
  await expect(hub).toBeVisible();
  const rows = page.locator('[data-testid^="settings-"][role="button"]:visible');
  const ids = await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')!));
  expect(ids.sort()).toEqual(Object.keys(paths).sort());
  let state = Number(process.env.FUZZ_SEED ?? 4729);
  try {
    while (ids.length) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const [id] = ids.splice(state % ids.length, 1);
      await page.getByTestId(id).click();
      await expect(page).toHaveURL(url => url.pathname === '/' + paths[id]);
      await expect(hub).toBeHidden();
      const actions = page.locator(
        '[role="button"]:visible,[role="switch"]:visible,[role="link"]:visible,input:visible',
      );
      await expect(actions.first()).toBeVisible();
      reached[paths[id]] = await actions.evaluateAll(nodes =>
        nodes.map(
          node => node.getAttribute('data-testid') ?? node.getAttribute('role') ?? node.tagName,
        ),
      );
      await page.goBack();
      await expect(hub).toBeVisible();
      expect(errors).toEqual([]);
    }
  } finally {
    await info.attach('settings-journeys', {
      contentType: 'application/json',
      body: JSON.stringify({ reached, errors }),
    });
  }
});
