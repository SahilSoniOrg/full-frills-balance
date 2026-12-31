import { randomUUID } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import {
  E2E_AUTH_TOKEN,
  E2E_DEFAULT_SEED_USER_NAME,
  E2E_DEFAULT_WORKPLACE_LABEL,
} from '../../../src/testing/e2eConstants';

// With the local Supabase stack running and E2E_SUPABASE_* exported:
// EXPO_PUBLIC_SUPABASE_URL="$E2E_SUPABASE_URL" EXPO_PUBLIC_SUPABASE_ANON_KEY="$E2E_SUPABASE_ANON_KEY" bun run e2e:build:web
// bun run e2e:test:web cloud-lifecycle.spec.ts
// E2E_SUPABASE_SERVICE_ROLE_KEY belongs only to the Playwright process, never the app.
const url = process.env.E2E_SUPABASE_URL;
const serviceKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;
const firstEntry = 'Detox grocery history item 1';
const secondSpace = "Second E2E User's Personal workplace";
const useCloud = 'Use Cloud Alex';
const useLocal = 'Keep local name';

type Login = { email: string; password: string };
type Lab = {
  device: () => Promise<Page>;
  register: (page: Page, expectedName: string) => Promise<Login>;
  cloudName: (login: Login) => Promise<string>;
  entries: (login: Login) => Promise<string[]>;
  spaces: (login: Login) => Promise<string[]>;
};

const test = base.extend<{ lab: Lab }>({
  lab: async ({ browser, baseURL }, runCase) => {
    if (!url || !serviceKey || !baseURL)
      throw new Error('Missing local Supabase or Playwright config');
    const api = new URL(url);
    if (
      !['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname) ||
      api.origin !== url.replace(/\/$/, '')
    )
      throw new Error('Cloud lifecycle tests require a loopback Supabase origin');
    const admin = createClient(api.origin, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const pages: Page[] = [];
    const ids = new Map<string, string>();
    const idFor = (login: Login) => {
      const id = ids.get(login.email);
      if (!id) throw new Error('Unknown test account');
      return id;
    };
    try {
      await runCase({
        async device() {
          const context = await browser.newContext({ baseURL, serviceWorkers: 'block' });
          await context.route('**/*', route => {
            const origin = new URL(route.request().url()).origin;
            return [api.origin, new URL(baseURL).origin].includes(origin)
              ? route.continue()
              : route.abort();
          });
          const page = await context.newPage();
          pages.push(page);
          return page;
        },
        async register(page, expectedName) {
          const login = {
            email: `balance-${randomUUID()}@example.com`,
            password: `Test-${randomUUID()}-9a!`,
          };
          await page.goto('/cloud-account');
          await page.getByTestId('cloud-auth-email-toggle').click();
          await page.getByTestId('cloud-auth-mode-toggle-item-signUp').click();
          await expect(page.getByTestId('cloud-profile-signup-name')).toHaveValue(expectedName);
          const response = page.waitForResponse(
            r =>
              r.url().startsWith(api.origin + '/auth/v1/signup') && r.request().method() === 'POST',
          );
          await submit(page, login);
          const signup = await response;
          expect(signup.ok()).toBe(true);
          const body = await signup.json();
          const user = body.user ?? body;
          expect(user.email).toBe(login.email);
          expect(user.id).toBeTruthy();
          ids.set(login.email, user.id);
          await expect(page.getByTestId('cloud-account-sign-out')).toBeVisible();
          await expect(page.getByText(login.email, { exact: true })).toBeVisible();
          return login;
        },
        async cloudName(login) {
          const { data, error } = await admin.auth.admin.getUserById(idFor(login));
          if (error) throw error;
          return data.user.user_metadata.display_name;
        },
        async entries(login) {
          const { data: space, error: lookupError } = await admin
            .from('workplaces')
            .select('id')
            .eq('owner_user_id', idFor(login))
            .single();
          if (lookupError) throw lookupError;
          const { data, error } = await admin
            .from('workplace_records')
            .select('payload')
            .eq('workplace_id', space.id)
            .eq('deleted', false)
            .like('record_key', 'journal:%');
          if (error) throw error;
          return data.map(row => row.payload.description).sort();
        },
        async spaces(login) {
          const { data, error } = await admin
            .from('workplaces')
            .select('name')
            .eq('owner_user_id', idFor(login));
          if (error) throw error;
          return data.map(row => row.name).sort();
        },
      });
    } finally {
      await Promise.all(pages.map(p => p.context().close()));
      const failures = await Promise.all(
        [...ids.values()].map(async id => (await admin.auth.admin.deleteUser(id)).error),
      );
      expect(failures.filter(Boolean), 'Disposable account cleanup failed').toEqual([]);
    }
  },
});

test.skip(!url || !serviceKey, 'Requires local E2E_SUPABASE_URL and E2E_SUPABASE_SERVICE_ROLE_KEY');
test.use({ actionTimeout: 12000, trace: 'off', video: 'off', screenshot: 'off' });

async function seed(
  page: Page,
  profile: 'journal-suggestions' | 'picker-ready' | 'onboarded' = 'onboarded',
) {
  const params = new URLSearchParams({
    e2eAuth: E2E_AUTH_TOKEN,
    e2eSeedProfile: profile,
    e2eReset: '1',
  });
  await page.goto('/?' + params);
  if (profile === 'picker-ready')
    await page.getByText(E2E_DEFAULT_WORKPLACE_LABEL, { exact: true }).click();
  await expect(page.getByTestId('dashboard-screen')).toBeVisible({ timeout: 90000 });
}

async function submit(page: Page, login: Login) {
  await page.getByTestId('cloud-auth-email-input').fill(login.email);
  await page.getByTestId('cloud-auth-password-input').fill(login.password);
  await page.getByTestId('cloud-auth-submit').click();
}

async function signIn(page: Page, login: Login) {
  await page.getByTestId('cloud-auth-email-toggle').click();
  await submit(page, login);
  await expect(page.getByText(login.email, { exact: true })).toBeVisible();
}

function space(page: Page, name: string) {
  return page
    .getByTestId(/^cloud-workplace-row-/)
    .filter({ has: page.getByText(name, { exact: true }) });
}

async function openManageSpaces(page: Page) {
  await page.getByRole('button', { name: /Open navigation drawer/ }).click();
  await page.getByRole('button', { name: 'Manage spaces', exact: true }).click();
}

async function openActiveSpaceSettings(page: Page, name = E2E_DEFAULT_WORKPLACE_LABEL) {
  await openManageSpaces(page);
  await space(page, name).getByRole('button', { name: 'Manage' }).click();
}

async function publish(page: Page, name = E2E_DEFAULT_WORKPLACE_LABEL) {
  await page.goto('/manage-spaces');
  const row = space(page, name);
  const rowId = await row.getAttribute('data-testid');
  if (!rowId) throw new Error('Space row has no ID');
  await row.getByTestId(/^cloud-workplace-publish-/).click();
  const published = page.waitForResponse(
    response => response.url().endsWith('/rest/v1/rpc/publish_workplace') && response.ok(),
  );
  await page.getByTestId('publish-disclosure-confirm').click();
  const { workplaceId } = await (await published).json();
  await expect(row.getByTestId(/^cloud-workplace-publish-/)).toHaveCount(0);
  await expect(row.getByText(/^[A-Z]{3} · Synced$/)).toBeVisible();
  await waitForPublishedWebSave(page, workplaceId);
  return rowId.slice('cloud-workplace-row-'.length);
}

async function waitForStoredWorkplace(page: Page, id: string, mode: 'published' | 'removed') {
  await expect
    .poll(() =>
      page.evaluate(
        async ({ id, mode }) => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('full-frills-balance');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const rows = await new Promise<unknown[]>((resolve, reject) => {
            const request = db
              .transaction('LokiIncrementalData')
              .objectStore('LokiIncrementalData')
              .getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          db.close();
          const containsPublished = (value: unknown): boolean => {
            if (typeof value === 'string') {
              try {
                return containsPublished(JSON.parse(value));
              } catch {
                return false;
              }
            }
            if (!value || typeof value !== 'object') return false;
            if (
              mode === 'published' &&
              'cloud_workplace_id' in value &&
              value.cloud_workplace_id === id
            )
              return true;
            if (mode === 'removed' && 'id' in value && value.id === id && 'name' in value)
              return true;
            return Object.values(value).some(containsPublished);
          };
          return containsPublished(rows);
        },
        { id, mode },
      ),
    )
    .toBe(mode === 'published');
}

async function waitForPublishedWebSave(page: Page, workplaceId: string) {
  await waitForStoredWorkplace(page, workplaceId, 'published');
}

// A full web navigation recreates Loki. Wait for its incremental save before leaving.
async function waitForWebSave(page: Page, text: string) {
  await expect
    .poll(() =>
      page.evaluate(async needle => {
        return new Promise<boolean>((resolve, reject) => {
          const name = 'full-frills-balance';
          const request = indexedDB.open(name);
          request.onupgradeneeded = () => request.transaction?.abort();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const store = 'LokiIncrementalData';
            if (!db.objectStoreNames.contains(store)) {
              db.close();
              resolve(false);
              return;
            }
            const rows = db.transaction(store).objectStore(store).getAll();
            rows.onsuccess = () => resolve(JSON.stringify(rows.result).includes(needle));
            rows.onerror = () => reject(rows.error);
            db.close();
          };
        });
      }, text),
    )
    .toBe(true);
}

async function restore(page: Page, login: Login) {
  await page.goto('/');
  await expect(page.getByTestId('onboarding-name-input')).toHaveValue('');
  await page.getByTestId('onboarding-restore-button').click();
  await page.getByTestId('privacy-acknowledgement-continue-button').click();
  await page.getByTestId('cloud-auth-email-toggle').click();
  await submit(page, login);
  await expect(page.getByText(`Signed in as ${login.email}`, { exact: true })).toBeVisible();
  const selectedSpace = page.getByTestId(/^setup-cloud-space-/);
  await expect(selectedSpace).toContainText(E2E_DEFAULT_WORKPLACE_LABEL);
  await selectedSpace.click();
  await expect(page.getByTestId('dashboard-screen')).toBeVisible();
  await waitForWebSave(page, firstEntry);
}

async function renameProfile(page: Page, name: string) {
  await page.goto('/personalization-settings');
  const field = page.getByRole('textbox');
  await field.fill(name);
  await page.getByTestId('profile-name-save').click();
}

for (const choice of [useCloud, useLocal]) {
  test(`profile mismatch • ${choice} persists across reload and a second device`, async ({
    lab,
  }) => {
    const a = await lab.device();
    const b = await lab.device();
    await seed(a);
    const login = await lab.register(a, E2E_DEFAULT_SEED_USER_NAME);
    expect(await lab.cloudName(login)).toBe(E2E_DEFAULT_SEED_USER_NAME);
    await renameProfile(a, 'Cloud Alex');
    await expect.poll(() => lab.cloudName(login)).toBe('Cloud Alex');
    await seed(b);
    await b.goto('/cloud-account');
    await signIn(b, login);
    await expect(b.getByRole('textbox')).toHaveValue(E2E_DEFAULT_SEED_USER_NAME);
    await expect(b.getByText('Your account name is Cloud Alex.', { exact: true })).toBeVisible();
    expect(await lab.cloudName(login)).toBe('Cloud Alex');
    await b.getByText(choice, { exact: true }).click();
    await expect(b.getByText(useCloud, { exact: true })).toBeHidden();
    const expected = choice === useCloud ? 'Cloud Alex' : E2E_DEFAULT_SEED_USER_NAME;
    await expect.poll(() => lab.cloudName(login)).toBe('Cloud Alex');
    await b.reload();
    await expect(b.getByTestId('cloud-account-sign-out')).toBeVisible();
    await expect(b.getByText(useLocal, { exact: true })).toHaveCount(0);
    await b.goto('/personalization-settings');
    await expect(b.getByRole('textbox')).toHaveValue(expected);
    expect(await lab.spaces(login)).toEqual([]);
  });
}

async function openEditor(page: Page) {
  await page.goto('/activity');
  await page
    .getByTestId('journal-entry-card-title')
    .filter({ hasText: firstEntry, visible: true })
    .first()
    .click();
  await page.getByTestId('edit-button').click();
  await expect(page.getByTestId('journal-description-input')).toHaveValue(firstEntry);
}

async function saveOffline(page: Page, description: string) {
  await page.context().setOffline(true);
  const field = page.getByTestId('journal-description-input');
  await field.fill(description);
  await field.blur();
  await page.getByTestId('submit-footer-button').filter({ visible: true }).click();
  await expect(field).toBeHidden();
  await waitForWebSave(page, description);
  await expect(
    page.getByText(description, { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  // Finish returning to the list on both clients before reconnecting either one.
  await expect(page.getByRole('button', { name: /Open navigation drawer/ })).toBeVisible();
}

async function checkBooks(page: Page, description: string) {
  await page.goto('/activity');
  await expect(
    page.getByTestId('journal-entry-card-title').filter({ hasText: description, visible: true }),
  ).toHaveCount(1);
  await page.goto('/accounts');
  const bank = page
    .getByTestId('account-card')
    .filter({ has: page.getByText('Bank', { exact: true }) });
  await expect(bank.getByTestId('account-card-amount-row')).toContainText('-$72.00');
}

test('two offline edits to one transaction converge after Keep mine, reload, and a fresh restore', async ({
  lab,
}) => {
  test.setTimeout(300000);
  const a = await lab.device();
  const b = await lab.device();
  await seed(a, 'journal-suggestions');
  const login = await lab.register(a, E2E_DEFAULT_SEED_USER_NAME);
  await a.goto('/manage-spaces');
  await a.getByTestId(/^cloud-workplace-publish-/).click();
  await a.getByTestId('publish-disclosure-cancel').click();
  await expect(a.getByTestId('publish-disclosure-sheet')).toBeHidden();
  expect(await lab.spaces(login)).toEqual([]);
  await publish(a);
  await restore(b, login);
  const original = Array.from({ length: 6 }, (_, i) => `Detox grocery history item ${i + 1}`);
  expect(await lab.entries(login)).toEqual(original);
  await Promise.all([openEditor(a), openEditor(b)]);
  const fromA = 'Groceries A';
  const fromB = 'Groceries B';
  await Promise.all([saveOffline(a, fromA), saveOffline(b, fromB)]);
  expect(await lab.entries(login)).toEqual(original);
  await a.context().setOffline(false);
  await openActiveSpaceSettings(a);
  await a.getByTestId('workplace-sync-retry-button').click();
  await expect.poll(() => lab.entries(login)).toEqual([...original.slice(1), fromA]);
  await b.context().setOffline(false);
  await openActiveSpaceSettings(b);
  await b.getByTestId('workplace-sync-retry-button').click();
  await expect(b.getByTestId('workplace-sync-conflicts-count')).not.toHaveText('0');
  await b.getByTestId('workplace-review-sync-conflicts').click();
  const conflict = b.getByTestId(/^sync-conflict-card-/).filter({ hasText: fromB });
  await expect(conflict).toContainText(fromA);
  await conflict.getByTestId(/^sync-conflict-keep-mine-/).click();
  await expect.poll(() => lab.entries(login)).toEqual([...original.slice(1), fromB]);
  await a.goto('/');
  await expect(a.getByTestId('dashboard-screen').filter({ visible: true })).toBeVisible();
  await openActiveSpaceSettings(a);
  await a.getByTestId('workplace-sync-retry-button').click();
  await expect(
    a.getByTestId('workplace-sync-status-row').getByText(/^Synced(?: · Last synced .+)?$/),
  ).toBeVisible();
  await Promise.all([checkBooks(a, fromB), checkBooks(b, fromB)]);
  const c = await lab.device();
  await restore(c, login);
  await checkBooks(c, fromB);
});

test('sign-out backup includes the paused Space even when a local-only Space is active', async ({
  lab,
}) => {
  const page = await lab.device();
  await seed(page, 'picker-ready');
  const login = await lab.register(page, 'Second E2E User');
  await publish(page);
  await space(page, E2E_DEFAULT_WORKPLACE_LABEL)
    .getByTestId(/^cloud-workplace-open-/)
    .click();
  await page.getByTestId('workplace-sync-mode-control-item-off').click();
  await expect(page.getByText(/Offline edits stay queued/).first()).toBeVisible();
  await page.getByTestId(/^workplace-edit-/).click();
  const queuedName = 'Pending household books';
  await page.getByTestId('workplace-editor-name-input').fill(queuedName);
  await page.getByTestId('workplace-editor-save-button').click();
  await expect(page.getByTestId(/^workplace-edit-/)).toContainText(queuedName);
  await waitForWebSave(page, queuedName);
  await page.goto('/');
  await expect(page.getByTestId('dashboard-screen')).toBeVisible();
  await openManageSpaces(page);
  await space(page, secondSpace)
    .getByTestId(/^cloud-workplace-open-/)
    .click();
  await expect(page.getByTestId('dashboard-screen').filter({ visible: true })).toBeVisible();
  await openActiveSpaceSettings(page, secondSpace);
  await expect(page.getByTestId(/^workplace-edit-/)).toContainText(secondSpace);
  await page.goto('/cloud-account');
  await page.getByTestId('cloud-account-sign-out').click();
  await expect(page.getByTestId('sign-out-local-preserved-notice')).toBeVisible();
  await expect(page.getByTestId('sign-out-unsynced-warning')).toBeVisible();
  await expect(page.getByTestId('sign-out-confirm-button')).toBeDisabled();
  await page.getByTestId('sign-out-export-backup').click();
  await page.getByTestId('data-export').click();
  const scope = page.getByTestId('data-export-scope');
  await expect(scope).toContainText(queuedName);
  await expect(scope).toContainText(secondSpace);
  expect(await lab.spaces(login)).toEqual([E2E_DEFAULT_WORKPLACE_LABEL]);
  await page.goto('/cloud-account');
  await page.getByTestId('cloud-account-sign-out').click();
  await page.getByTestId('sign-out-cancel-button').click();
  await expect(page.getByTestId('sign-out-cancel-button')).toBeHidden();
  await page.goto('/manage-spaces');
  await expect(space(page, queuedName)).toBeVisible();
});

test('switching identities removes downloaded books, preserves local-only books and restores the original account', async ({
  lab,
}) => {
  const page = await lab.device();
  await seed(page, 'picker-ready');
  const first = await lab.register(page, 'Second E2E User');
  const firstSpaceId = await publish(page);
  await page.goto('/cloud-account');
  const dashboard = page.getByTestId('dashboard-screen');
  const reviewChanged = page.getByText(/Close and review sign-out again/);
  async function reviewAndConfirm() {
    await page.getByTestId('cloud-account-sign-out').click();
    const review = page.getByTestId('cloud-sign-out-review');
    await expect(review.getByTestId('sign-out-local-preserved-notice')).toBeVisible();
    await expect(review).toContainText(secondSpace);
    await expect(review).toContainText(E2E_DEFAULT_WORKPLACE_LABEL);
    await page.getByTestId('sign-out-confirm-button').click();
  }
  await reviewAndConfirm();
  // A final sync after publication can invalidate the original removal review.
  await expect(dashboard.or(reviewChanged)).toBeVisible();
  if (await reviewChanged.isVisible()) {
    await page.getByTestId('sign-out-cancel-button').click();
    await reviewAndConfirm();
  }
  await expect(dashboard).toBeVisible();
  await waitForStoredWorkplace(page, firstSpaceId, 'removed');
  const second = await lab.register(page, 'Second E2E User');
  await page.goto('/manage-spaces');
  await expect(space(page, secondSpace)).toBeVisible();
  await expect(space(page, E2E_DEFAULT_WORKPLACE_LABEL)).toHaveCount(0);
  expect(await lab.spaces(second)).toEqual([]);
  await renameProfile(page, 'Second account');
  await expect.poll(() => lab.cloudName(second)).toBe('Second account');
  expect(await lab.cloudName(first)).toBe('Second E2E User');
  await page.goto('/cloud-account');
  await page.getByTestId('cloud-account-sign-out').click();
  await page.getByTestId('sign-out-confirm-button').click();
  await expect(page.getByTestId('sign-out-confirm-button')).toBeHidden();
  await page.goto('/cloud-account');
  await signIn(page, first);
  await page.getByText('Use Second E2E User', { exact: true }).click();
  await expect(page.getByText('Use Second E2E User', { exact: true })).toBeHidden();
  await page.goto('/manage-spaces');
  await page.getByTestId(/^cloud-workplace-download-/).click();
  await expect(
    space(page, E2E_DEFAULT_WORKPLACE_LABEL).getByText(/^[A-Z]{3} · Synced$/),
  ).toBeVisible();
  await expect(space(page, secondSpace)).toBeVisible();
  expect(await lab.cloudName(second)).toBe('Second account');
});

for (const rpc of ['list_cloud_workplaces', 'list_device_registrations'] as const) {
  test(`authenticated session survives a failed ${rpc} and retries without credentials`, async ({
    lab,
  }) => {
    const owner = await lab.device();
    await seed(owner);
    const login = await lab.register(owner, E2E_DEFAULT_SEED_USER_NAME);
    await publish(owner);
    const next = await lab.device();
    await seed(next);
    await next.goto('/cloud-account');
    const pattern = new URL('/rest/v1/rpc/' + rpc, url).href + '*';
    await next.route(pattern, route => route.abort('failed'));
    await signIn(next, login);
    await expect(next.getByTestId('cloud-account-sign-out')).toBeVisible();
    await expect(next.getByTestId('cloud-auth-email-input')).toHaveCount(0);
    if (rpc === 'list_cloud_workplaces') {
      await next.goto('/manage-spaces');
      const alert = next.getByRole('alert').filter({ hasText: 'Could not load cloud Spaces.' });
      await expect(alert).toBeVisible();
      await expect(next.getByTestId(/^cloud-workplace-download-/)).toHaveCount(0);
      await next.unroute(pattern);
      await alert.getByText('Try again', { exact: true }).click();
      await expect(alert).toHaveCount(0);
      await expect(next.getByTestId(/^cloud-workplace-download-/).first()).toBeVisible();
    } else {
      await next.goto('/device-settings');
      const deviceError = next.getByText('We couldn’t load your devices.', { exact: true });
      await expect(deviceError).toBeVisible();
      await next.unroute(pattern);
      await next.getByRole('button', { name: 'Retry', exact: true }).click();
      await expect(deviceError).toHaveCount(0);
      await expect(
        next.getByText(/Device registrations do not show recent activity/),
      ).toBeVisible();
    }
    await next.goto('/cloud-account');
    await expect(next.getByText(login.email, { exact: true })).toBeVisible();
  });
}
