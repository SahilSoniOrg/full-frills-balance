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

const a = await signUp();
const b = await signUp();

// 1. Idempotent server-side User mapping (distinct from auth.users.id and across users)
const identity1 = await rpc(a.session, 'resolve_current_user', {});
const identity2 = await rpc(a.session, 'resolve_current_user', {});
const identityB = await rpc(b.session, 'resolve_current_user', {});
assert.equal(identity1.status, 200);
assert.equal(identity1.value.userId, identity2.value.userId);
assert.notEqual(identity1.value.userId, a.authUser.id);
assert.equal(identityB.status, 200);
assert.notEqual(identityB.value.userId, b.authUser.id);
assert.notEqual(identity1.value.userId, identityB.value.userId);

// 2. Idempotent Device enrollment (and isolation when another User reuses an installation key)
async function enroll(user, key) {
  const result = await rpc(user.session, 'enroll_device', {
    p_installation_key: key,
    p_platform: 'web',
  });
  assert.equal(result.status, 200);
  return result.value;
}
const sharedInstallKey = randomUUID();
const d1 = await enroll(a, sharedInstallKey);
const retry = await enroll(a, sharedInstallKey);
const d2 = await enroll(a, randomUUID());
const db = await enroll(b, sharedInstallKey);

assert.equal(d1.isNew, true);
assert.equal(retry.isNew, false);
assert.equal(d1.deviceId, retry.deviceId);
assert.notEqual(d1.deviceId, d1.userId);
assert.notEqual(d1.deviceId, a.authUser.id);
assert.notEqual(d1.deviceId, d2.deviceId);
assert.notEqual(db.deviceId, d1.deviceId);
assert.equal(db.userId, identityB.value.userId);
assert.equal(
  (await table(a.session, `devices?user_id=eq.${d1.userId}`)).value.filter(
    device => device.revoked_at === null,
  ).length,
  2,
);

// 3. Seed one Workplace owned by User A (admin-only; no publish API yet)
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

// 4. Owner accesses their own Workplace with an active enrolled Device
const ownerList = await rpc(a.session, 'list_owned_workplaces', listArgs(d1.deviceId), d1.deviceId);
assert.equal(ownerList.status, 200);
assert.equal(ownerList.value.workplaces[0].workplaceId, workplaceId);

const ownerAuth = await rpc(
  a.session,
  'authorize_workplace_access',
  authArgs(d1.deviceId),
  d1.deviceId,
);
assert.equal(ownerAuth.status, 200);
assert.deepEqual(ownerAuth.value, {
  contractVersion: 'workplace-sync.v1',
  workplaceId,
  actingUserId: d1.userId,
  originDeviceId: d1.deviceId,
  role: 'owner',
});

assert.equal(
  (await table(a.session, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, d1.deviceId)).value
    .length,
  1,
);
assert.equal(
  (
    await table(
      a.session,
      `workplace_memberships?workplace_id=eq.${workplaceId}`,
      'GET',
      undefined,
      d1.deviceId,
    )
  ).value.length,
  1,
);

// 5. Missing or mismatched x-ffb-device-id header is denied even for the owner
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

// 6. Direct table mutations are denied for authenticated users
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

// 7. Cross-User denial: User B cannot access User A's Workplace, identity, or Device
assert.deepEqual(
  (await rpc(b.session, 'list_owned_workplaces', listArgs(db.deviceId), db.deviceId)).value
    .workplaces,
  [],
);
const bSpoofedList = await rpc(
  b.session,
  'list_owned_workplaces',
  listArgs(d1.deviceId),
  d1.deviceId,
);
assert.equal(bSpoofedList.status, 403);
assert.equal(bSpoofedList.value.message, 'DEVICE_NOT_ENROLLED');

const bMismatchedList = await rpc(
  b.session,
  'list_owned_workplaces',
  listArgs(d1.deviceId),
  db.deviceId,
);
assert.equal(bMismatchedList.status, 403);
assert.equal(bMismatchedList.value.message, 'DEVICE_NOT_ENROLLED');

const bOwnDeviceAuth = await rpc(
  b.session,
  'authorize_workplace_access',
  authArgs(db.deviceId),
  db.deviceId,
);
assert.equal(bOwnDeviceAuth.status, 403);
assert.equal(bOwnDeviceAuth.value.message, 'WORKPLACE_ACCESS_DENIED');

const bSpoofedDeviceAuth = await rpc(
  b.session,
  'authorize_workplace_access',
  authArgs(d1.deviceId),
  d1.deviceId,
);
assert.equal(bSpoofedDeviceAuth.status, 403);
assert.equal(bSpoofedDeviceAuth.value.message, 'DEVICE_NOT_ENROLLED');

for (const deviceHeader of [db.deviceId, d1.deviceId]) {
  assert.equal(
    (await table(b.session, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, deviceHeader))
      .value.length,
    0,
  );
  assert.equal(
    (
      await table(
        b.session,
        `workplace_memberships?workplace_id=eq.${workplaceId}`,
        'GET',
        undefined,
        deviceHeader,
      )
    ).value.length,
    0,
  );
}
assert.equal((await table(b.session, `users?id=eq.${d1.userId}`)).value.length, 0);
assert.equal((await table(b.session, `user_identities?user_id=eq.${d1.userId}`)).value.length, 0);
assert.equal((await table(b.session, `devices?user_id=eq.${d1.userId}`)).value.length, 0);

// 8. Unauthenticated (anon) requests and unsupported contract versions are rejected
for (const [fn, payload] of [
  ['resolve_current_user', {}],
  ['enroll_device', { p_installation_key: randomUUID(), p_platform: 'web' }],
  ['list_owned_workplaces', listArgs(d1.deviceId)],
  ['authorize_workplace_access', authArgs(d1.deviceId)],
]) {
  const anonResult = await rpc(null, fn, payload, d1.deviceId);
  assert.ok(
    anonResult.status === 401 || anonResult.status === 403,
    `anon ${fn} returned ${anonResult.status}`,
  );
}
const anonTable = await table(null, `workplaces?id=eq.${workplaceId}`, 'GET', undefined, d1.deviceId);
assert.ok(anonTable.status === 401 || anonTable.status === 403);

const unsupportedList = await rpc(
  a.session,
  'list_owned_workplaces',
  { p_contract_version: 'workplace-sync.v999', p_origin_device_id: d1.deviceId },
  d1.deviceId,
);
assert.equal(unsupportedList.status, 400);
assert.equal(unsupportedList.value.message, 'CONTRACT_VERSION_UNSUPPORTED');

const unsupportedAuth = await rpc(
  a.session,
  'authorize_workplace_access',
  {
    p_contract_version: 'workplace-sync.v999',
    p_workplace_id: workplaceId,
    p_origin_device_id: d1.deviceId,
  },
  d1.deviceId,
);
assert.equal(unsupportedAuth.status, 400);
assert.equal(unsupportedAuth.value.message, 'CONTRACT_VERSION_UNSUPPORTED');

// 9. Revoked Device is denied on all endpoints and re-enrollment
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

// 10. Local latency baseline for empty owned Workplace list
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

// 11. PR 4: Staged publish, incomplete upload invisibility, idempotent retry, duplicate rejection, excluded payload rejection, and download
const pubWpId = randomUUID();
const pubIdempotencyKey = `pub-${randomUUID()}`;
const accBankId = `acc-bank-${randomUUID()}`;
const accFoodId = `acc-food-${randomUUID()}`;
const jrnId = `jrn-${randomUUID()}`;
const personId = `per-${randomUUID()}`;
const auditId = `aud-${randomUUID()}`;

const beginRes = await rpc(
  a.session,
  'begin_workplace_publish',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_idempotency_key: pubIdempotencyKey,
    p_client_schema_version: 42,
    p_client_app_version: '1.0.1',
    p_client_published_at_ms: now,
    p_workplace: {
      id: pubWpId,
      name: 'Published Books',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt: now - 5000,
      updatedAt: now - 1000,
    },
    p_workplace_settings: {
      workplaceId: pubWpId,
      autoSettlePeopleBalances: true,
      automaticTransactionCapture: null,
      openCaptureMerchants: [],
      captureDescriptionDefaults: {},
      captureCategoryDefaults: [],
      dismissedPatternIds: [],
      accountMatcherSuppressions: [],
      safeToSpendDays: 30,
    },
    p_expected_chunk_count: 5,
  },
  d1.deviceId,
);
assert.equal(beginRes.status, 200);
assert.equal(beginRes.value.status, 'staging');
const sessionId = beginRes.value.sessionId;

// Incomplete upload must stay invisible to list and download, and finalize must fail
const beforeFinalizeList = await rpc(a.session, 'list_owned_workplaces', listArgs(d1.deviceId), d1.deviceId);
assert.equal(beforeFinalizeList.value.workplaces.some(w => w.workplaceId === pubWpId), false);
const earlyDownload = await rpc(
  a.session,
  'get_workplace_snapshot',
  { p_contract_version: 'workplace-sync.v1', p_workplace_id: pubWpId, p_origin_device_id: d1.deviceId },
  d1.deviceId,
);
assert.equal(earlyDownload.status, 403);
const earlyFinalize = await rpc(
  a.session,
  'finalize_workplace_publish',
  { p_contract_version: 'workplace-sync.v1', p_origin_device_id: d1.deviceId, p_session_id: sessionId },
  d1.deviceId,
);
assert.equal(earlyFinalize.status, 400);
assert.equal(earlyFinalize.value.message, 'INCOMPLETE_PUBLISH_SNAPSHOT');

// Excluded entity type & excluded fields rejected server-side
const badEntityChunk = await rpc(
  a.session,
  'upload_workplace_publish_chunk',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_session_id: sessionId,
    p_chunk_index: 0,
    p_entity_type: 'balanceSnapshots',
    p_records: [],
  },
  d1.deviceId,
);
assert.equal(badEntityChunk.status, 400);

const badEmailInboxChunk = await rpc(
  a.session,
  'upload_workplace_publish_chunk',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_session_id: sessionId,
    p_chunk_index: 0,
    p_entity_type: 'transactionInboxRecords',
    p_records: [
      {
        id: 'inb-email',
        workplaceId: pubWpId,
        channel: 'email',
        deviceSourceId: 'gmail-1',
        inputDate: now,
        inputFingerprint: 'fp',
        parseStatus: 'PARSED',
        parsedAmount: null,
        parsedCurrencyCode: null,
        parsedMerchant: null,
        parsedAccountSource: null,
        referenceNumber: null,
        direction: 'DEBIT',
        processingStatus: 'PENDING',
        linkedJournalId: null,
        duplicateJournalId: null,
        duplicateConfidence: null,
        parseConfidence: null,
        parseReason: null,
        metadataJson: null,
        firstSeenAt: now,
        lastScannedAt: now,
        processedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  },
  d1.deviceId,
);
assert.equal(badEmailInboxChunk.status, 400);

// Upload valid chunks
const validChunks = [
  [
    'accounts',
    [
      {
        id: accBankId,
        workplaceId: pubWpId,
        name: 'Bank',
        accountType: 'ASSET',
        accountSubtype: 'BANK_CHECKING',
        currencyCode: 'INR',
        parentAccountId: null,
        description: null,
        icon: null,
        color: null,
        orderNum: 0,
        reconciledAt: null,
        archivedAt: null,
        createdAt: now - 4000,
        updatedAt: now - 4000,
        deletedAt: null,
      },
      {
        id: accFoodId,
        workplaceId: pubWpId,
        name: 'Food',
        accountType: 'EXPENSE',
        accountSubtype: 'EXPENSE',
        currencyCode: 'INR',
        parentAccountId: null,
        description: null,
        icon: null,
        color: null,
        orderNum: 1,
        reconciledAt: null,
        archivedAt: null,
        createdAt: now - 4000,
        updatedAt: now - 4000,
        deletedAt: null,
      },
    ],
  ],
  [
    'journals',
    [
      {
        id: jrnId,
        workplaceId: pubWpId,
        journalDate: now - 3000,
        description: 'Coffee',
        notes: null,
        currencyCode: 'INR',
        status: 'POSTED',
        originalJournalId: null,
        reversingJournalId: null,
        plannedPaymentId: null,
        totalAmount: 250,
        transactionCount: 2,
        displayType: 'EXPENSE',
        createdAt: now - 3000,
        updatedAt: now - 3000,
        deletedAt: null,
      },
    ],
  ],
  [
    'transactions',
    [
      {
        id: `tx-1-${randomUUID()}`,
        workplaceId: pubWpId,
        journalId: jrnId,
        accountId: accFoodId,
        amount: 250,
        transactionType: 'DEBIT',
        currencyCode: 'INR',
        transactionDate: now - 3000,
        notes: null,
        exchangeRate: null,
        createdAt: now - 3000,
        updatedAt: now - 3000,
        deletedAt: null,
      },
      {
        id: `tx-2-${randomUUID()}`,
        workplaceId: pubWpId,
        journalId: jrnId,
        accountId: accBankId,
        amount: 250,
        transactionType: 'CREDIT',
        currencyCode: 'INR',
        transactionDate: now - 3000,
        notes: null,
        exchangeRate: null,
        createdAt: now - 3000,
        updatedAt: now - 3000,
        deletedAt: null,
      },
    ],
  ],
  [
    'people',
    [
      {
        id: personId,
        workplaceId: pubWpId,
        name: 'Alice',
        notes: null,
        icon: null,
        color: null,
        defaultCurrencyCode: 'INR',
        paymentHandle: null,
        phone: null,
        email: 'alice@example.com',
        isPinned: false,
        archivedAt: null,
        createdAt: now - 2500,
        updatedAt: now - 2500,
        deletedAt: null,
      },
    ],
  ],
  [
    'auditLogs',
    [
      {
        id: auditId,
        workplaceId: pubWpId,
        entityType: 'person',
        entityId: personId,
        action: 'CREATE',
        changes: JSON.stringify({ schemaVersion: 2, actor: { type: 'unknown' }, after: { name: 'Alice', email: 'alice@example.com' } }),
        timestamp: now - 2500,
        createdAt: now - 2500,
        source: 'app',
        eventType: 'person.created',
        correlationId: null,
      },
    ],
  ],
];

for (let i = 0; i < validChunks.length; i++) {
  const [entityType, records] = validChunks[i];
  const chunkRes = await rpc(
    a.session,
    'upload_workplace_publish_chunk',
    {
      p_contract_version: 'workplace-sync.v1',
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_chunk_index: i,
      p_entity_type: entityType,
      p_records: records,
    },
    d1.deviceId,
  );
  assert.equal(chunkRes.status, 200);
}

// Finalize creates ownership + checkpoint 1
const finalRes = await rpc(
  a.session,
  'finalize_workplace_publish',
  { p_contract_version: 'workplace-sync.v1', p_origin_device_id: d1.deviceId, p_session_id: sessionId },
  d1.deviceId,
);
assert.equal(finalRes.status, 200);
assert.equal(finalRes.value.workplaceId, pubWpId);
assert.equal(finalRes.value.checkpoint, 1);

// Idempotent retry returns original result verbatim
const retryFinal = await rpc(
  a.session,
  'finalize_workplace_publish',
  { p_contract_version: 'workplace-sync.v1', p_origin_device_id: d1.deviceId, p_session_id: sessionId },
  d1.deviceId,
);
assert.equal(retryFinal.status, 200);
assert.deepEqual(retryFinal.value, finalRes.value);

// Duplicate publish under a new idempotency key is rejected (never merges or overwrites)
const dupPublish = await rpc(
  a.session,
  'begin_workplace_publish',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_idempotency_key: `pub-${randomUUID()}`,
    p_client_schema_version: 42,
    p_client_app_version: '1.0.1',
    p_client_published_at_ms: now,
    p_workplace: {
      id: pubWpId,
      name: 'Attempted Overwrite',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
      createdAt: now,
      updatedAt: now,
    },
    p_workplace_settings: {
      workplaceId: pubWpId,
      autoSettlePeopleBalances: false,
      automaticTransactionCapture: null,
      openCaptureMerchants: [],
      captureDescriptionDefaults: {},
      captureCategoryDefaults: [],
      dismissedPatternIds: [],
      accountMatcherSuppressions: [],
      safeToSpendDays: 30,
    },
    p_expected_chunk_count: 1,
  },
  d1.deviceId,
);
assert.equal(dupPublish.status, 409);
assert.equal(dupPublish.value.message, 'WORKPLACE_ALREADY_PUBLISHED');

// Owner download returns consistent snapshot with Person.email and preserved audit provenance
const downloadRes = await rpc(
  a.session,
  'get_workplace_snapshot',
  { p_contract_version: 'workplace-sync.v1', p_workplace_id: pubWpId, p_origin_device_id: d1.deviceId },
  d1.deviceId,
);
assert.equal(downloadRes.status, 200);
assert.equal(downloadRes.value.checkpoint, 1);
assert.equal(downloadRes.value.snapshot.people[0].email, 'alice@example.com');
assert.equal(downloadRes.value.snapshot.auditLogs[0].id, auditId);

// Wrong User and wrong Device denied on download
const bDownload = await rpc(
  b.session,
  'get_workplace_snapshot',
  { p_contract_version: 'workplace-sync.v1', p_workplace_id: pubWpId, p_origin_device_id: db.deviceId },
  db.deviceId,
);
assert.equal(bDownload.status, 403);
assert.equal(bDownload.value.message, 'WORKPLACE_ACCESS_DENIED');

const revokedDownload = await rpc(
  a.session,
  'get_workplace_snapshot',
  { p_contract_version: 'workplace-sync.v1', p_workplace_id: pubWpId, p_origin_device_id: d2.deviceId },
  d2.deviceId,
);
assert.equal(revokedDownload.status, 403);

console.log('PR 4 live publish/download, idempotency, staging invisibility, and access-control checks passed.');
