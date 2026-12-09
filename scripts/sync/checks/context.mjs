import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

export function createVerifyContext() {
  const supabaseCli =
    process.env.SUPABASE_CLI ??
    (existsSync('/opt/homebrew/bin/supabase-go') ? '/opt/homebrew/bin/supabase-go' : 'supabase');
  const output = execFileSync(supabaseCli, ['status', '-o', 'env'], { encoding: 'utf8' });
  const values = Object.fromEntries(
    output
      .split('\n')
      .map(line => line.match(/^([A-Z0-9_]+)="(.*)"$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
  const url = 'http://127.0.0.1:54321';
  assert.equal(values.API_URL, url, 'Local Supabase must use the configured API URL.');
  assert.ok(values.ANON_KEY, 'Local Supabase status must include ANON_KEY.');
  assert.ok(values.SERVICE_ROLE_KEY, 'Local Supabase status must include SERVICE_ROLE_KEY.');

  const admin = createClient(url, values.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const password = `Test-${randomUUID()}-aA1!`;

  async function rpc(session, name, body = {}) {
    const headers = {
      apikey: values.ANON_KEY,
      'Content-Type': 'application/json',
    };
    if (session) headers.Authorization = `Bearer ${session.access_token}`;

    const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: response.status, value: await response.json().catch(() => null) };
  }

  async function table(session, resource, method = 'GET', body) {
    const headers = {
      apikey: values.ANON_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };
    if (session) headers.Authorization = `Bearer ${session.access_token}`;

    const response = await fetch(`${url}/rest/v1/${resource}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, value: await response.json().catch(() => null) };
  }

  async function signUp() {
    const client = createClient(url, values.ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await client.auth.signUp({
      email: `${randomUUID()}@example.com`,
      password,
    });
    assert.ifError(result.error);
    assert.ok(result.data.session, 'Local auth must return a session after sign-up.');
    const sessionResult = await client.auth.setSession({
      access_token: result.data.session.access_token,
      refresh_token: result.data.session.refresh_token,
    });
    assert.ifError(sessionResult.error);

    return {
      client,
      session: result.data.session,
      authUser: result.data.user,
    };
  }

  async function enroll(user, installationKey = randomUUID()) {
    const result = await rpc(user.session, 'enroll_device', {
      p_installation_key: installationKey,
      p_platform: 'web',
    });
    assert.equal(result.status, 200, JSON.stringify(result.value));
    user.userId = result.value.userId;
    return result.value;
  }

  async function publish(
    user,
    device,
    {
      workplaceId = randomUUID(),
      records = [],
      workplaceMetadata,
    } = {},
  ) {
    const wpRecord = records.find(r => r.recordKey === `workplace:${workplaceId}`);
    const metadata =
      workplaceMetadata ??
      (wpRecord?.payload
        ? {
            ...(wpRecord.payload.name ? { name: wpRecord.payload.name } : {}),
            ...(wpRecord.payload.icon ? { icon: wpRecord.payload.icon } : {}),
            ...(wpRecord.payload.defaultCurrencyCode
              ? { defaultCurrencyCode: wpRecord.payload.defaultCurrencyCode }
              : {}),
          }
        : {});
    const finalized = await rpc(user.session, 'publish_workplace', {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_records: records,
      p_workplace_metadata: metadata,
    });
    assert.equal(finalized.status, 200, JSON.stringify(finalized.value));
    return {
      workplaceId,
      finalized: finalized.value,
    };
  }

  async function push(user, device, workplaceId, actions) {
    return rpc(user.session, 'push_workplace_actions', {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_actions: actions,
    });
  }

  return { admin, signUp, enroll, rpc, table, publish, push, randomUUID };
}
