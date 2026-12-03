import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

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
    Authorization: `Bearer ${session.access_token}`,
    'Content-Type': 'application/json',
  };
  if (deviceId) headers['x-ffb-device-id'] = deviceId;
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return { status: response.status, value: await response.json() };
}
async function table(session, path, method = 'GET', body, deviceId) {
  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${session.access_token}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };
  if (deviceId) headers['x-ffb-device-id'] = deviceId;
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, value: await response.json().catch(() => null) };
}
const a = await signUp();
const b = await signUp();
const identity1 = await rpc(a.session, 'resolve_current_user', {});
const identity2 = await rpc(a.session, 'resolve_current_user', {});
assert.equal(identity1.status, 200);
assert.equal(identity1.value.userId, identity2.value.userId);
assert.notEqual(identity1.value.userId, a.authUser.id);
async function enroll(user, key) {
  const result = await rpc(user.session, 'enroll_device', {
    p_installation_key: key,
    p_platform: 'web',
  });
  assert.equal(result.status, 200);
  return result.value;
}
const key = randomUUID();
const d1 = await enroll(a, key);
const retry = await enroll(a, key);
const d2 = await enroll(a, randomUUID());
const db = await enroll(b, randomUUID());
assert.equal(d1.deviceId, retry.deviceId);
assert.notEqual(d1.deviceId, d2.deviceId);
assert.equal(
  (await table(a.session, `devices?user_id=eq.${d1.userId}`)).value.filter(
    device => device.revoked_at === null,
  ).length,
  2,
);
const workplaceId = randomUUID();
const now = Date.now();
assert.ifError(
  (
    await admin.from('workplaces').insert({
      id: workplaceId,
      name: 'Integration test',
      default_currency_code: 'INR',
      published_by_device_id: d1.deviceId,
      published_at_ms: now,
      created_at_ms: now,
      updated_at_ms: now,
    })
  ).error,
);
assert.ifError(
  (
    await admin
      .from('workplace_memberships')
      .insert({ workplace_id: workplaceId, user_id: d1.userId, role: 'owner' })
  ).error,
);
const listArgs = id => ({ p_contract_version: 'workplace-sync.v1', p_origin_device_id: id });
const authArgs = id => ({ ...listArgs(id), p_workplace_id: workplaceId });
assert.equal(
  (await rpc(a.session, 'list_owned_workplaces', listArgs(d1.deviceId), d1.deviceId)).value
    .workplaces[0].workplaceId,
  workplaceId,
);
assert.equal(
  (await rpc(a.session, 'authorize_workplace_access', authArgs(d1.deviceId), d1.deviceId)).status,
  200,
);
assert.equal(
  (await table(a.session, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, d1.deviceId)).value
    .length,
  1,
);
for (const header of [undefined, randomUUID()]) {
  assert.equal(
    (await rpc(a.session, 'list_owned_workplaces', listArgs(d1.deviceId), header)).status,
    403,
  );
  assert.equal(
    (await rpc(a.session, 'authorize_workplace_access', authArgs(d1.deviceId), header)).status,
    403,
  );
  assert.equal(
    (await table(a.session, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, header)).value
      .length,
    0,
  );
}
for (const name of ['workplaces', 'workplace_memberships']) {
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    const result = await table(
      a.session,
      `${name}?${name === 'workplaces' ? 'id' : 'workplace_id'}=eq.${workplaceId}`,
      method,
      method === 'DELETE'
        ? undefined
        : name === 'workplaces'
          ? method === 'PATCH'
            ? { name: 'Unauthorized' }
            : {
                id: randomUUID(),
                name: 'Unauthorized',
                default_currency_code: 'INR',
                published_by_device_id: d1.deviceId,
                published_at_ms: now,
                created_at_ms: now,
                updated_at_ms: now,
              }
          : { workplace_id: workplaceId, user_id: db.userId, role: 'owner' },
      d1.deviceId,
    );
    assert.ok(result.status >= 400, `${name} ${method} returned ${result.status}`);
  }
}
assert.deepEqual(
  (await rpc(b.session, 'list_owned_workplaces', listArgs(db.deviceId), db.deviceId)).value
    .workplaces,
  [],
);
assert.equal(
  (await rpc(b.session, 'authorize_workplace_access', authArgs(db.deviceId), db.deviceId)).status,
  403,
);
assert.equal(
  (await rpc(b.session, 'authorize_workplace_access', authArgs(d1.deviceId), d1.deviceId)).status,
  403,
);
assert.equal(
  (await table(b.session, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, db.deviceId)).value
    .length,
  0,
);
assert.ifError(
  (
    await admin
      .from('devices')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', d2.deviceId)
  ).error,
);
assert.equal(
  (await rpc(a.session, 'list_owned_workplaces', listArgs(d2.deviceId), d2.deviceId)).status,
  403,
);
assert.equal(
  (await rpc(a.session, 'authorize_workplace_access', authArgs(d2.deviceId), d2.deviceId)).status,
  403,
);
assert.equal(
  (await table(a.session, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, d2.deviceId)).value
    .length,
  0,
);
const revokedEnrollment = await rpc(a.session, 'enroll_device', {
  p_installation_key: d2.installationKey,
  p_platform: 'web',
});
assert.equal(revokedEnrollment.status, 403);
assert.equal(revokedEnrollment.value.message, 'DEVICE_REVOKED');
const samples = [];
for (let i = 0; i < 30; i++) {
  const start = performance.now();
  const result = await rpc(b.session, 'list_owned_workplaces', listArgs(db.deviceId), db.deviceId);
  assert.equal(result.status, 200);
  assert.deepEqual(result.value.workplaces, []);
  samples.push(performance.now() - start);
}
samples.sort((x, y) => x - y);
console.log(
  `Live identity and authorization checks passed; empty list p95 ${samples[Math.ceil(samples.length * 0.95) - 1].toFixed(1)} ms (30 sequential local requests).`,
);
