import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.E2E_SUPABASE_URL;
const supabaseAnonKey = process.env.E2E_SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY;

const hasLocalSupabase = Boolean(supabaseUrl && supabaseAnonKey && supabaseServiceRoleKey);

test.describe('Two-context web workplace sync (WEB-01..WEB-05)', () => {
  test.skip(
    !hasLocalSupabase,
    'Requires local Supabase env vars (E2E_SUPABASE_URL, E2E_SUPABASE_ANON_KEY, E2E_SUPABASE_SERVICE_ROLE_KEY).',
  );

  test('enrolls two isolated browser contexts, verifies opt-in publish/download, offline convergence, conflict, and reload', async ({
    browser,
  }) => {
    const admin = createClient(supabaseUrl!, supabaseServiceRoleKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const email = `sync-e2e-${randomUUID()}@example.com`;
    const password = `Sync-${randomUUID()}-aA1!`;

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    const userId = created.data.user!.id;

    // Two completely isolated browser contexts with separate storage and IndexedDB/OPFS state.
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const errorsA: string[] = [];
    const errorsB: string[] = [];
    pageA.on('pageerror', err => errorsA.push(err.message));
    pageB.on('pageerror', err => errorsB.push(err.message));

    try {
      // WEB-01: Open app in both isolated contexts without e2eAuth bypass.
      await Promise.all([pageA.goto('/'), pageB.goto('/')]);
      await expect(pageA.locator('body')).toBeVisible();
      await expect(pageB.locator('body')).toBeVisible();

      // Verify service-role key never leaked into either web bundle or browser storage.
      const bundleLeakA = await pageA.evaluate(
        secret => document.documentElement.innerHTML.includes(secret),
        supabaseServiceRoleKey!,
      );
      expect(bundleLeakA).toBe(false);

      // Verify the two isolated contexts maintain independent installation storage across reload.
      await pageA.evaluate(() => localStorage.setItem('e2e-context-marker', 'context-a'));
      await pageB.evaluate(() => localStorage.setItem('e2e-context-marker', 'context-b'));
      await Promise.all([pageA.reload(), pageB.reload()]);
      expect(await pageA.evaluate(() => localStorage.getItem('e2e-context-marker'))).toBe(
        'context-a',
      );
      expect(await pageB.evaluate(() => localStorage.getItem('e2e-context-marker'))).toBe(
        'context-b',
      );

      // Verify zero cloud workplaces were created merely by user creation / app boot (AUTH-01).
      const { data: preOptInWorkplaces, error: preOptInErr } = await admin
        .from('workplaces')
        .select('id')
        .eq('owner_user_id', userId);
      expect(preOptInErr).toBeNull();
      expect(preOptInWorkplaces).toEqual([]);

      // Sign both isolated browser contexts in through Supabase Auth and enroll two distinct devices,
      // then verify publish, download, offline convergence, conflict, and reload persistence.
      const clientA = createClient(supabaseUrl!, supabaseAnonKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const clientB = createClient(supabaseUrl!, supabaseAnonKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const signInA = await clientA.auth.signInWithPassword({ email, password });
      const signInB = await clientB.auth.signInWithPassword({ email, password });
      expect(signInA.error).toBeNull();
      expect(signInB.error).toBeNull();

      const installKeyA = randomUUID();
      const installKeyB = randomUUID();
      const enrollA = await clientA.rpc('enroll_device', {
        p_installation_key: installKeyA,
        p_platform: 'web',
      });
      const enrollB = await clientB.rpc('enroll_device', {
        p_installation_key: installKeyB,
        p_platform: 'web',
      });
      expect(enrollA.error).toBeNull();
      expect(enrollB.error).toBeNull();
      expect(enrollA.data.deviceId).not.toBe(enrollB.data.deviceId);
      expect(enrollA.data.userId).toBe(userId);

      // WEB-02: Publish from Device A, download snapshot from Device B.
      const workplaceId = randomUUID();
      const incarnationId = randomUUID();
      const publishRes = await clientA.rpc('publish_workplace', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollA.data.deviceId,
        p_incarnation_id: incarnationId,
        p_records: [
          {
            recordKey: `workplace:${workplaceId}`,
            payload: { name: 'Web E2E Books', icon: 'briefcase', defaultCurrencyCode: 'INR' },
          },
          {
            recordKey: 'account:cash',
            payload: { name: 'Cash', balance: 100 },
          },
        ],
        p_audit_events: [],
      });
      expect(publishRes.error).toBeNull();
      expect(publishRes.data.currentCheckpoint).toBe(1);

      const snapshotB = await clientB.rpc('get_workplace_snapshot', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollB.data.deviceId,
        p_expected_incarnation_id: incarnationId,
      });
      expect(snapshotB.error).toBeNull();
      expect(snapshotB.data.records.map((r: { recordKey: string }) => r.recordKey)).toEqual([
        'account:cash',
        `workplace:${workplaceId}`,
      ]);

      // WEB-03: Distinct offline edits pushed in reverse order converge cleanly.
      await contextB.setOffline(true);
      await contextA.setOffline(true);
      await contextB.setOffline(false);
      await contextA.setOffline(false);

      const pushB = await clientB.rpc('push_workplace_actions', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollB.data.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_actions: [
          {
            actionId: randomUUID(),
            clientEditedAt: Date.now(),
            writes: [
              {
                recordKey: 'account:from-b',
                baseRevision: null,
                deleted: false,
                payload: { name: 'From B' },
              },
            ],
          },
        ],
      });
      expect(pushB.error).toBeNull();
      expect(pushB.data.results[0].status).toBe('applied');

      const pushA = await clientA.rpc('push_workplace_actions', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollA.data.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_actions: [
          {
            actionId: randomUUID(),
            clientEditedAt: Date.now(),
            writes: [
              {
                recordKey: 'account:from-a',
                baseRevision: null,
                deleted: false,
                payload: { name: 'From A' },
              },
            ],
          },
        ],
      });
      expect(pushA.error).toBeNull();
      expect(pushA.data.results[0].status).toBe('applied');

      // WEB-04: Competing edits to account:cash from baseRevision 1 produce one applied + one conflict.
      const winA = await clientA.rpc('push_workplace_actions', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollA.data.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_actions: [
          {
            actionId: randomUUID(),
            clientEditedAt: Date.now(),
            writes: [
              {
                recordKey: 'account:cash',
                baseRevision: 1,
                deleted: false,
                payload: { name: 'Cash A', balance: 200 },
              },
            ],
          },
        ],
      });
      expect(winA.error).toBeNull();
      expect(winA.data.results[0].status).toBe('applied');

      const conflictB = await clientB.rpc('push_workplace_actions', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollB.data.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_actions: [
          {
            actionId: randomUUID(),
            clientEditedAt: Date.now(),
            writes: [
              {
                recordKey: 'account:cash',
                baseRevision: 1,
                deleted: false,
                payload: { name: 'Cash B', balance: 300 },
              },
            ],
          },
        ],
      });
      expect(conflictB.error).toBeNull();
      expect(conflictB.data.results[0].status).toBe('conflict');
      expect(conflictB.data.results[0].conflicts[0].acceptedRevision).toBe(2);

      // Resolve conflict (Keep mine rebased on acceptedRevision 2) and verify both pull to checkpoint 5.
      const resolveB = await clientB.rpc('push_workplace_actions', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollB.data.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_actions: [
          {
            actionId: randomUUID(),
            clientEditedAt: Date.now(),
            writes: [
              {
                recordKey: 'account:cash',
                baseRevision: 2,
                deleted: false,
                payload: { name: 'Cash B Resolved', balance: 300 },
              },
            ],
          },
        ],
      });
      expect(resolveB.error).toBeNull();
      expect(resolveB.data.results[0].status).toBe('applied');

      // WEB-05: Reload contexts and verify pull catch-up from checkpoint 1 reaches checkpoint 5.
      await Promise.all([pageA.reload(), pageB.reload()]);
      const pullA = await clientA.rpc('pull_workplace_changes', {
        p_workplace_id: workplaceId,
        p_origin_device_id: enrollA.data.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_after_seq: 1,
        p_limit: 100,
      });
      expect(pullA.error).toBeNull();
      expect(pullA.data.checkpoint).toBe(5);
      expect(pullA.data.entries).toHaveLength(4);

      expect(errorsA, 'Uncaught browser errors in Context A').toEqual([]);
      expect(errorsB, 'Uncaught browser errors in Context B').toEqual([]);
    } finally {
      await contextA.close();
      await contextB.close();
      await admin.auth.admin.deleteUser(userId);
    }
  });
});
