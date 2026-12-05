import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

export function createVerifyContext() {
  const clientSchemaVersion = 45;
  const supabaseCli =
    process.env.SUPABASE_CLI ??
    (existsSync('/opt/homebrew/bin/supabase-go') ? '/opt/homebrew/bin/supabase-go' : 'supabase');
  const environment = execFileSync(supabaseCli, ['status', '-o', 'env'], {
    encoding: 'utf8',
  });
  const values = Object.fromEntries(
    environment
      .split('\n')
      .map(line => line.match(/^([A-Z_]+)="(.*)"$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value]),
  );
  const url = 'http://127.0.0.1:54321';
  assert.equal(values.API_URL, url);
  const anonKey = values.ANON_KEY;
  const admin = createClient(url, values.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const password = `Test-${randomUUID()}-aA1!`;

  async function signUp() {
    const client = createClient(url, anonKey, { auth: { persistSession: false } });
    const result = await client.auth.signUp({ email: `${randomUUID()}@example.com`, password });
    assert.ifError(result.error);
    assert.ok(result.data.session);
    return { client, session: result.data.session, authUser: result.data.user };
  }

  async function rpc(session, name, body, deviceId) {
    const headers = {
      apikey: anonKey,
      'Content-Type': 'application/json',
    };
    if (session) headers.Authorization = `Bearer ${session.access_token}`;
    if (deviceId) headers['x-ffb-device-id'] = deviceId;
    const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    return { status: response.status, value: await response.json().catch(() => null) };
  }

  async function table(session, path, method = 'GET', body, deviceId) {
    const headers = {
      apikey: anonKey,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };
    if (session) headers.Authorization = `Bearer ${session.access_token}`;
    if (deviceId) headers['x-ffb-device-id'] = deviceId;
    const response = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, value: await response.json().catch(() => null) };
  }

  async function enroll(user, key) {
    const result = await rpc(user.session, 'enroll_device', {
      p_installation_key: key,
      p_platform: 'web',
    });
    assert.equal(result.status, 200);
    return result.value;
  }

  return { clientSchemaVersion, admin, signUp, rpc, table, enroll };
}
