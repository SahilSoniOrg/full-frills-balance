import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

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
const anonTable = await table(
  null,
  `workplaces?id=eq.${workplaceId}`,
  'GET',
  undefined,
  d1.deviceId,
);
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

const beginArgs = {
  p_contract_version: 'workplace-sync.v1',
  p_origin_device_id: d1.deviceId,
  p_idempotency_key: pubIdempotencyKey,
  p_client_schema_version: clientSchemaVersion,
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
};
const preRolloutPublish = await rpc(
  a.session,
  'begin_workplace_publish',
  { ...beginArgs, p_client_schema_version: 44 },
  d1.deviceId,
);
assert.equal(preRolloutPublish.status, 400);
assert.equal(preRolloutPublish.value.message, 'CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=45');

const beginRes = await rpc(a.session, 'begin_workplace_publish', beginArgs, d1.deviceId);
assert.equal(beginRes.status, 200);
assert.equal(beginRes.value.status, 'staging');
const sessionId = beginRes.value.sessionId;

// Incomplete upload must stay invisible to list and download, and finalize must fail
const beforeFinalizeList = await rpc(
  a.session,
  'list_owned_workplaces',
  listArgs(d1.deviceId),
  d1.deviceId,
);
assert.equal(
  beforeFinalizeList.value.workplaces.some(w => w.workplaceId === pubWpId),
  false,
);
const earlyDownload = await rpc(
  a.session,
  'get_workplace_snapshot',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
  },
  d1.deviceId,
);
assert.equal(earlyDownload.status, 403);
const earlyFinalize = await rpc(
  a.session,
  'finalize_workplace_publish',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_session_id: sessionId,
  },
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
        changes: JSON.stringify({
          schemaVersion: 2,
          actor: { type: 'unknown' },
          after: { name: 'Alice', email: 'alice@example.com' },
        }),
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
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_session_id: sessionId,
  },
  d1.deviceId,
);
assert.equal(finalRes.status, 200);
assert.equal(finalRes.value.workplaceId, pubWpId);
assert.equal(finalRes.value.checkpoint, 1);

// Idempotent retry returns original result verbatim
const retryFinal = await rpc(
  a.session,
  'finalize_workplace_publish',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_session_id: sessionId,
  },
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
    p_client_schema_version: clientSchemaVersion,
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
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
  },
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
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: db.deviceId,
  },
  db.deviceId,
);
assert.equal(bDownload.status, 403);
assert.equal(bDownload.value.message, 'WORKPLACE_ACCESS_DENIED');

const revokedDownload = await rpc(
  a.session,
  'get_workplace_snapshot',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d2.deviceId,
  },
  d2.deviceId,
);
assert.equal(revokedDownload.status, 403);

console.log(
  'PR 4 live publish/download, idempotency, staging invisibility, and access-control checks passed.',
);

// 12. PR 5: Incremental push/pull, idempotent lost-response retry, concurrent conflict + independent progress,
//     tombstones, access/validation/version rejection, and Planned Payment occurrence guard.
const d3 = await enroll(a, randomUUID());
const jrnDev1 = `jrn-d1-${randomUUID()}`;
const jrnDev3 = `jrn-d3-${randomUUID()}`;
const actDev1 = randomUUID();
const actDev3 = randomUUID();
const auditDev1 = `aud-d1-${randomUUID()}`;

// 12a. Two enrolled Devices exchange distinct offline edits
const pushD1 = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: actDev1,
        kind: 'journal.upsert',
        clientEditedAt: now + 100,
        baseRevisions: { [`journal:${jrnDev1}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          journal: {
            id: jrnDev1,
            workplaceId: pubWpId,
            journalDate: now + 100,
            description: 'Device 1 Tea',
            notes: null,
            currencyCode: 'INR',
            status: 'POSTED',
            originalJournalId: null,
            reversingJournalId: null,
            plannedPaymentId: null,
            totalAmount: 120,
            transactionCount: 2,
            displayType: 'EXPENSE',
            createdAt: now + 100,
            updatedAt: now + 100,
            deletedAt: null,
          },
          transactions: [
            {
              id: `tx-d1-1-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: jrnDev1,
              accountId: accFoodId,
              amount: 120,
              transactionType: 'DEBIT',
              currencyCode: 'INR',
              transactionDate: now + 100,
              notes: null,
              exchangeRate: null,
              createdAt: now + 100,
              updatedAt: now + 100,
              deletedAt: null,
            },
            {
              id: `tx-d1-2-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: jrnDev1,
              accountId: accBankId,
              amount: 120,
              transactionType: 'CREDIT',
              currencyCode: 'INR',
              transactionDate: now + 100,
              notes: null,
              exchangeRate: null,
              createdAt: now + 100,
              updatedAt: now + 100,
              deletedAt: null,
            },
          ],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [
          {
            id: auditDev1,
            workplaceId: pubWpId,
            entityType: 'journal',
            entityId: jrnDev1,
            action: 'CREATE',
            changes: JSON.stringify({ schemaVersion: 2, action: 'CREATE' }),
            timestamp: now + 100,
            createdAt: now + 100,
            source: 'app',
            eventType: 'journal.created',
            correlationId: null,
          },
        ],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(pushD1.status, 200);
assert.equal(pushD1.value.results[0].status, 'applied');
assert.equal(pushD1.value.results[0].serverSeq, 2);

// 12b. Retry after lost response returns duplicate_idempotent with same serverSeq and no duplicate event
const pushD1Retry = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: actDev1,
        kind: 'journal.upsert',
        clientEditedAt: now + 100,
        baseRevisions: { [`journal:${jrnDev1}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          journal: { id: jrnDev1 },
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(pushD1Retry.status, 200);
assert.equal(pushD1Retry.value.results[0].status, 'duplicate_idempotent');
assert.equal(pushD1Retry.value.results[0].serverSeq, 2);

// 12c. Stale concurrent edit conflicts while an independent action in the SAME push still applies
const staleActId = randomUUID();
const mixedPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: staleActId,
        kind: 'journal.upsert',
        clientEditedAt: now + 200,
        baseRevisions: { [`journal:${jrnId}`]: 99 },
        dependencies: [],
        payload: {
          journal: {
            id: jrnId,
            workplaceId: pubWpId,
            journalDate: now,
            description: 'Stale Coffee Edit',
            notes: null,
            currencyCode: 'INR',
            status: 'POSTED',
            originalJournalId: null,
            reversingJournalId: null,
            plannedPaymentId: null,
            totalAmount: 250,
            transactionCount: 2,
            displayType: 'EXPENSE',
            createdAt: now,
            updatedAt: now + 200,
            deletedAt: null,
          },
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
      {
        actionId: actDev3,
        kind: 'journal.upsert',
        clientEditedAt: now + 200,
        baseRevisions: { [`journal:${jrnDev3}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          journal: {
            id: jrnDev3,
            workplaceId: pubWpId,
            journalDate: now + 200,
            description: 'Device 3 Snacks',
            notes: null,
            currencyCode: 'INR',
            status: 'POSTED',
            originalJournalId: null,
            reversingJournalId: null,
            plannedPaymentId: null,
            totalAmount: 180,
            transactionCount: 2,
            displayType: 'EXPENSE',
            createdAt: now + 200,
            updatedAt: now + 200,
            deletedAt: null,
          },
          transactions: [
            {
              id: `tx-d3-1-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: jrnDev3,
              accountId: accFoodId,
              amount: 180,
              transactionType: 'DEBIT',
              currencyCode: 'INR',
              transactionDate: now + 200,
              notes: null,
              exchangeRate: null,
              createdAt: now + 200,
              updatedAt: now + 200,
              deletedAt: null,
            },
            {
              id: `tx-d3-2-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: jrnDev3,
              accountId: accBankId,
              amount: 180,
              transactionType: 'CREDIT',
              currencyCode: 'INR',
              transactionDate: now + 200,
              notes: null,
              exchangeRate: null,
              createdAt: now + 200,
              updatedAt: now + 200,
              deletedAt: null,
            },
          ],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(mixedPush.status, 200);
assert.equal(mixedPush.value.results[0].status, 'conflict');
assert.equal(mixedPush.value.results[0].conflict.conflictReason, 'revision_mismatch');
assert.equal(mixedPush.value.results[1].status, 'applied');
assert.equal(mixedPush.value.results[1].serverSeq, 3);

// 12d. Pull recovery from old checkpoint (afterSeq = 1) returns both events in strict serverSeq order
const pullRes = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_after_seq: 1,
    p_limit: 50,
  },
  d1.deviceId,
);
assert.equal(pullRes.status, 200);
assert.deepEqual(
  pullRes.value.entries.map(e => e.serverSeq),
  [2, 3],
);
assert.equal(pullRes.value.nextSeq, 3);
assert.equal(pullRes.value.hasMore, false);

// 12e. Wrong User, wrong Device, missing dependency, invalid payload, and unsupported contract version rejected safely
const wrongUserPush = await rpc(
  b.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: db.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now,
        baseRevisions: {},
        dependencies: [],
        payload: {},
        auditEvents: [],
      },
    ],
  },
  db.deviceId,
);
assert.equal(wrongUserPush.status, 403);

const wrongDevicePull = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d2.deviceId,
    p_after_seq: 0,
    p_limit: 10,
  },
  d2.deviceId,
);
assert.equal(wrongDevicePull.status, 403);

const unsupportedPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v999',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now,
        baseRevisions: {},
        dependencies: [],
        payload: {},
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(unsupportedPush.status, 400);
assert.equal(unsupportedPush.value.message, 'CONTRACT_VERSION_UNSUPPORTED');

const missingDepAndInvalid = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now,
        baseRevisions: {},
        dependencies: ['account:does-not-exist'],
        payload: {},
        auditEvents: [],
      },
      {
        actionId: randomUUID(),
        kind: 'inbox_record.upsert',
        clientEditedAt: now,
        baseRevisions: {},
        dependencies: [],
        payload: {
          inboxRecord: {
            id: 'inb-bad',
            workplaceId: pubWpId,
            channel: 'email',
          },
        },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(missingDepAndInvalid.status, 200);
assert.equal(missingDepAndInvalid.value.results[0].status, 'rejected_dependency');
assert.equal(missingDepAndInvalid.value.results[1].status, 'rejected_validation');

// 12f. Planned Payment occurrence guard: cannot create two active POSTED journals for one occurrence
const planId = `pp-${randomUUID()}`;
const occDay = Math.floor(now / 86400000) * 86400000;
const occJrn1 = `jrn-occ-1-${randomUUID()}`;
const occJrn2 = `jrn-occ-2-${randomUUID()}`;

const planCreate = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'planned_payment.upsert',
        clientEditedAt: now + 300,
        baseRevisions: { [`planned_payment:${planId}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          plannedPayment: {
            id: planId,
            workplaceId: pubWpId,
            name: 'Monthly Rent',
            description: null,
            amount: 10000,
            currencyCode: 'INR',
            fxMode: null,
            destinationAmount: null,
            fromAccountId: accBankId,
            toAccountId: accFoodId,
            intervalN: 1,
            intervalType: 'MONTHLY',
            startDate: occDay,
            endDate: null,
            nextOccurrence: occDay,
            status: 'ACTIVE',
            isAutoPost: true,
            recurrenceDay: 1,
            recurrenceMonth: null,
            createdAt: now + 300,
            updatedAt: now + 300,
            deletedAt: null,
          },
          deletedJournals: [],
          deletedTransactions: [],
        },
        auditEvents: [],
      },
      {
        actionId: randomUUID(),
        kind: 'planned_payment.occurrence_settle',
        clientEditedAt: now + 301,
        baseRevisions: {},
        dependencies: [`planned_payment:${planId}`],
        payload: {
          plannedPaymentId: planId,
          occurrenceDay: occDay,
          journal: {
            id: occJrn1,
            workplaceId: pubWpId,
            journalDate: occDay,
            description: 'Rent',
            notes: null,
            currencyCode: 'INR',
            status: 'POSTED',
            originalJournalId: null,
            reversingJournalId: null,
            plannedPaymentId: planId,
            totalAmount: 10000,
            transactionCount: 2,
            displayType: 'EXPENSE',
            createdAt: now + 301,
            updatedAt: now + 301,
            deletedAt: null,
          },
          retiredPlannedJournal: null,
          transactions: [
            {
              id: `tx-occ1-1-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: occJrn1,
              accountId: accFoodId,
              amount: 10000,
              transactionType: 'DEBIT',
              currencyCode: 'INR',
              transactionDate: occDay,
              notes: null,
              exchangeRate: null,
              createdAt: now + 301,
              updatedAt: now + 301,
              deletedAt: null,
            },
            {
              id: `tx-occ1-2-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: occJrn1,
              accountId: accBankId,
              amount: 10000,
              transactionType: 'CREDIT',
              currencyCode: 'INR',
              transactionDate: occDay,
              notes: null,
              exchangeRate: null,
              createdAt: now + 301,
              updatedAt: now + 301,
              deletedAt: null,
            },
          ],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
          plannedPayment: null,
        },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(planCreate.status, 200);
assert.equal(planCreate.value.results[0].status, 'applied');
assert.equal(planCreate.value.results[1].status, 'applied');

// Device 3 attempts to post a SECOND active POSTED journal for the same occurrence -> conflict!
const dupOccPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'planned_payment.occurrence_settle',
        clientEditedAt: now + 400,
        baseRevisions: {},
        dependencies: [`planned_payment:${planId}`],
        payload: {
          plannedPaymentId: planId,
          occurrenceDay: occDay,
          journal: {
            id: occJrn2,
            workplaceId: pubWpId,
            journalDate: occDay,
            description: 'Rent Duplicate',
            notes: null,
            currencyCode: 'INR',
            status: 'POSTED',
            originalJournalId: null,
            reversingJournalId: null,
            plannedPaymentId: planId,
            totalAmount: 10500,
            transactionCount: 2,
            displayType: 'EXPENSE',
            createdAt: now + 400,
            updatedAt: now + 400,
            deletedAt: null,
          },
          retiredPlannedJournal: null,
          transactions: [
            {
              id: `tx-occ2-1-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: occJrn2,
              accountId: accFoodId,
              amount: 10500,
              transactionType: 'DEBIT',
              currencyCode: 'INR',
              transactionDate: occDay,
              notes: null,
              exchangeRate: null,
              createdAt: now + 400,
              updatedAt: now + 400,
              deletedAt: null,
            },
            {
              id: `tx-occ2-2-${randomUUID()}`,
              workplaceId: pubWpId,
              journalId: occJrn2,
              accountId: accBankId,
              amount: 10500,
              transactionType: 'CREDIT',
              currencyCode: 'INR',
              transactionDate: occDay,
              notes: null,
              exchangeRate: null,
              createdAt: now + 400,
              updatedAt: now + 400,
              deletedAt: null,
            },
          ],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
          plannedPayment: null,
        },
        auditEvents: [],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(dupOccPush.status, 200);
assert.equal(dupOccPush.value.results[0].status, 'conflict');
assert.equal(dupOccPush.value.results[0].conflict.conflictReason, 'planned_occurrence_diverged');
assert.equal(dupOccPush.value.results[0].conflict.entityId, occJrn1);

console.log(
  'PR 5 live incremental push/pull, idempotency, conflicts, access/validation denial, and Planned Payment occurrence guard checks passed.',
);

// 13. PR 6: Conflict resolution engine live server checks (new actionId Keep mine, stale Keep mine re-conflict,
//     accepted_deletion journal reinstatement with audit event, budget tombstone monotonic reinstatement, and audit replay dedupe).

// 13a. Reusing staleActId returns stored conflict receipt; Keep mine with NEW actionId at acceptedRevision (1) succeeds -> rev 2.
const reuseConflictedId = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: staleActId,
        kind: 'journal.upsert',
        clientEditedAt: now + 500,
        baseRevisions: { [`journal:${jrnId}`]: 1 },
        dependencies: [],
        payload: {
          journal: { id: jrnId },
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(reuseConflictedId.status, 200);
assert.equal(reuseConflictedId.value.results[0].status, 'conflict');

const keepMineAct1 = randomUUID();
const keepMinePush1 = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: keepMineAct1,
        kind: 'journal.upsert',
        clientEditedAt: now + 510,
        baseRevisions: { [`journal:${jrnId}`]: 1 },
        dependencies: [],
        payload: {
          journal: {
            id: jrnId,
            workplaceId: pubWpId,
            journalDate: now - 3000,
            description: 'Keep Mine Coffee Rev 2',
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
            updatedAt: now + 510,
            deletedAt: null,
          },
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(keepMinePush1.status, 200);
assert.equal(keepMinePush1.value.results[0].status, 'applied');
assert.equal(keepMinePush1.value.results[0].newRevisions[`journal:${jrnId}`], 2);

// 13b. Delete/update: Device 1 deletes jrnId (rev 3), Device 3 sends stale edit -> accepted_deletion conflict ->
//      Keep mine reinstates jrnId with balanced lines + reinstatement audit event (rev 4).
const delJrnPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'journal.delete',
        clientEditedAt: now + 520,
        baseRevisions: { [`journal:${jrnId}`]: 2 },
        dependencies: [],
        payload: {
          journals: [
            {
              id: jrnId,
              workplaceId: pubWpId,
              journalDate: now - 3000,
              description: 'Keep Mine Coffee Rev 2',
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
              updatedAt: now + 520,
              deletedAt: now + 520,
            },
          ],
          transactions: [],
          openItems: [],
          settlementAllocations: [],
        },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(delJrnPush.status, 200);
assert.equal(delJrnPush.value.results[0].status, 'applied');
assert.equal(delJrnPush.value.results[0].newRevisions[`journal:${jrnId}`], 3);

const staleAfterDel = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'journal.upsert',
        clientEditedAt: now + 525,
        baseRevisions: { [`journal:${jrnId}`]: 2 },
        dependencies: [],
        payload: {
          journal: { id: jrnId },
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(staleAfterDel.status, 200);
assert.equal(staleAfterDel.value.results[0].status, 'conflict');
assert.equal(staleAfterDel.value.results[0].conflict.conflictReason, 'accepted_deletion');
assert.equal(staleAfterDel.value.results[0].conflict.acceptedRevision, 3);

const reinstateAuditId = `aud-reinstate-${randomUUID()}`;
const reinstatePush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'journal.upsert',
        clientEditedAt: now + 530,
        baseRevisions: { [`journal:${jrnId}`]: 3 },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          journal: {
            id: jrnId,
            workplaceId: pubWpId,
            journalDate: now - 3000,
            description: 'Reinstated Coffee',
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
            updatedAt: now + 530,
            deletedAt: null,
          },
          transactions: [],
          journalMetadata: null,
          openItems: [],
          settlementAllocations: [],
          inboxRecords: [],
        },
        auditEvents: [
          {
            id: reinstateAuditId,
            workplaceId: pubWpId,
            entityType: 'journal',
            entityId: jrnId,
            action: 'UPDATE',
            changes: JSON.stringify({
              schemaVersion: 2,
              action: 'UPDATE',
              eventType: 'journal.reinstated',
            }),
            timestamp: now + 530,
            createdAt: now + 530,
            source: 'sync',
            eventType: 'journal.reinstated',
            correlationId: staleAfterDel.value.results[0].conflict.conflictId,
          },
        ],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(reinstatePush.status, 200);
assert.equal(reinstatePush.value.results[0].status, 'applied');
assert.equal(reinstatePush.value.results[0].newRevisions[`journal:${jrnId}`], 4);

// 13c. Replaying the same audit event ID under a new audit.append action deduplicates without error or conflict
const replayAuditPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now + 535,
        baseRevisions: {},
        dependencies: [],
        payload: { auditEvents: [] },
        auditEvents: [
          {
            id: reinstateAuditId,
            workplaceId: pubWpId,
            entityType: 'journal',
            entityId: jrnId,
            action: 'UPDATE',
            changes: JSON.stringify({
              schemaVersion: 2,
              action: 'UPDATE',
              eventType: 'journal.reinstated',
            }),
            timestamp: now + 530,
            createdAt: now + 530,
            source: 'sync',
            eventType: 'journal.reinstated',
            correlationId: null,
          },
        ],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(replayAuditPush.status, 200);
assert.equal(replayAuditPush.value.results[0].status, 'applied');

// 13d. Hard-deleted budget tombstone reinstated via Keep mine advances revision monotonically (1 -> 2 -> 3)
const bdgId = `bdg-${randomUUID()}`;
const bdgLifecycle = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'budget.upsert',
        clientEditedAt: now + 540,
        baseRevisions: { [`budget:${bdgId}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          budget: {
            id: bdgId,
            workplaceId: pubWpId,
            name: 'Dining',
            amount: 3000,
            currencyCode: 'INR',
            startMonth: '2026-12',
            intervalType: 'MONTHLY',
            intervalN: 1,
            startDate: null,
            recurrenceDay: null,
            recurrenceMonth: null,
            active: true,
            assetAccountIds: [accBankId],
            createdAt: now + 540,
            updatedAt: now + 540,
          },
          budgetScopes: [
            {
              id: `bs-${randomUUID()}`,
              workplaceId: pubWpId,
              budgetId: bdgId,
              accountId: accFoodId,
              createdAt: now + 540,
              updatedAt: now + 540,
            },
          ],
        },
        auditEvents: [],
      },
      {
        actionId: randomUUID(),
        kind: 'budget.delete',
        clientEditedAt: now + 545,
        baseRevisions: { [`budget:${bdgId}`]: 1 },
        dependencies: [],
        payload: {
          tombstone: {
            entityType: 'budget',
            entityId: bdgId,
            workplaceId: pubWpId,
            deletedAt: now + 545,
          },
        },
        auditEvents: [],
      },
      {
        actionId: randomUUID(),
        kind: 'budget.upsert',
        clientEditedAt: now + 550,
        baseRevisions: { [`budget:${bdgId}`]: 2 },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          budget: {
            id: bdgId,
            workplaceId: pubWpId,
            name: 'Dining Reinstated',
            amount: 3500,
            currencyCode: 'INR',
            startMonth: '2026-12',
            intervalType: 'MONTHLY',
            intervalN: 1,
            startDate: null,
            recurrenceDay: null,
            recurrenceMonth: null,
            active: true,
            assetAccountIds: [accBankId],
            createdAt: now + 540,
            updatedAt: now + 550,
          },
          budgetScopes: [],
        },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(bdgLifecycle.status, 200);
assert.equal(bdgLifecycle.value.results[0].newRevisions[`budget:${bdgId}`], 1);
assert.equal(bdgLifecycle.value.results[1].newRevisions[`budget:${bdgId}`], 2);
assert.equal(bdgLifecycle.value.results[2].status, 'applied');
assert.equal(bdgLifecycle.value.results[2].newRevisions[`budget:${bdgId}`], 3);

console.log(
  'PR 6 live conflict resolution, accepted_deletion journal reinstatement, tombstone monotonic revision, and audit dedupe checks passed.',
);

// 14. PR 8: Automatic Workplace Planned Payment occurrence convergence live server checks
const pr8PlanA = `pp-pr8-a-${randomUUID()}`;
const pr8PlanB = `pp-pr8-b-${randomUUID()}`;
const pr8Day1 = Date.UTC(2026, 11, 1); // 2026-12-01 UTC start of day
const pr8Day2 = Date.UTC(2027, 0, 1); // 2027-01-01 UTC start of day
const pr8Day3 = Date.UTC(2027, 1, 1); // 2027-02-01 UTC start of day
const pr8Day4 = Date.UTC(2027, 2, 1); // 2027-03-01 UTC start of day

// Helper to build a balanced planned_payment.occurrence_settle action
function makeOccSettleAction({
  actionId = randomUUID(),
  planId: targetPlanId,
  occurrenceDay,
  journalId,
  status,
  amount,
  reverseTxOrder = false,
  originalPlannedDate = occurrenceDay,
  journalDate = occurrenceDay,
  extraMeta = {},
  inboxRecords = [],
  auditEvents = [],
  plannedPayment = null,
}) {
  const dr = {
    id: `tx-dr-${randomUUID()}`,
    workplaceId: pubWpId,
    journalId,
    accountId: accFoodId,
    amount,
    transactionType: 'DEBIT',
    currencyCode: 'INR',
    transactionDate: journalDate,
    notes: null,
    exchangeRate: null,
    createdAt: now + 600,
    updatedAt: now + 600,
    deletedAt: null,
  };
  const cr = {
    id: `tx-cr-${randomUUID()}`,
    workplaceId: pubWpId,
    journalId,
    accountId: accBankId,
    amount,
    transactionType: 'CREDIT',
    currencyCode: 'INR',
    transactionDate: journalDate,
    notes: null,
    exchangeRate: null,
    createdAt: now + 600,
    updatedAt: now + 600,
    deletedAt: null,
  };
  const metaJson = { originalPlannedDate, ...(extraMeta.metaJson ?? {}) };
  return {
    actionId,
    kind: 'planned_payment.occurrence_settle',
    clientEditedAt: now + 600,
    baseRevisions: { [`planned_payment:${targetPlanId}`]: 1 },
    dependencies: [`planned_payment:${targetPlanId}`],
    payload: {
      plannedPaymentId: targetPlanId,
      occurrenceDay,
      journal: {
        id: journalId,
        workplaceId: pubWpId,
        journalDate,
        description: `PR8 ${status}`,
        notes: null,
        currencyCode: 'INR',
        status,
        originalJournalId: null,
        reversingJournalId: null,
        plannedPaymentId: targetPlanId,
        totalAmount: amount,
        transactionCount: 2,
        displayType: 'EXPENSE',
        createdAt: now + 600,
        updatedAt: now + 600,
        deletedAt: null,
      },
      retiredPlannedJournal: null,
      transactions: reverseTxOrder ? [cr, dr] : [dr, cr],
      journalMetadata: {
        id: `jm-${randomUUID()}`,
        workplaceId: pubWpId,
        journalId,
        importSource: extraMeta.importSource ?? null,
        originalSmsId: extraMeta.originalSmsId ?? null,
        metadataJson: JSON.stringify(metaJson),
        referenceNumber: extraMeta.referenceNumber ?? null,
        captureReviewState: null,
        hasHistoricalSmsEvidence: null,
        createdAt: now + 600,
        updatedAt: now + 600,
      },
      openItems: [],
      settlementAllocations: [],
      inboxRecords,
      plannedPayment,
    },
    auditEvents,
  };
}

// Create two distinct planned payments (pr8PlanA with endDate=pr8Day3 for completion check, pr8PlanB with identical amount/accounts/day)
const createPr8Plans = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'planned_payment.upsert',
        clientEditedAt: now + 590,
        baseRevisions: { [`planned_payment:${pr8PlanA}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          plannedPayment: {
            id: pr8PlanA,
            workplaceId: pubWpId,
            name: 'PR8 Plan A',
            description: null,
            amount: 5000,
            currencyCode: 'INR',
            fxMode: null,
            destinationAmount: null,
            fromAccountId: accBankId,
            toAccountId: accFoodId,
            intervalN: 1,
            intervalType: 'MONTHLY',
            startDate: pr8Day1,
            endDate: pr8Day3,
            nextOccurrence: pr8Day1,
            status: 'ACTIVE',
            isAutoPost: false,
            recurrenceDay: 1,
            recurrenceMonth: null,
            createdAt: now + 590,
            updatedAt: now + 590,
            deletedAt: null,
          },
          deletedJournals: [],
          deletedTransactions: [],
        },
        auditEvents: [],
      },
      {
        actionId: randomUUID(),
        kind: 'planned_payment.upsert',
        clientEditedAt: now + 591,
        baseRevisions: { [`planned_payment:${pr8PlanB}`]: null },
        dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
        payload: {
          plannedPayment: {
            id: pr8PlanB,
            workplaceId: pubWpId,
            name: 'PR8 Plan B (same amount/accounts/day)',
            description: null,
            amount: 5000,
            currencyCode: 'INR',
            fxMode: null,
            destinationAmount: null,
            fromAccountId: accBankId,
            toAccountId: accFoodId,
            intervalN: 1,
            intervalType: 'MONTHLY',
            startDate: pr8Day1,
            endDate: null,
            nextOccurrence: pr8Day1,
            status: 'ACTIVE',
            isAutoPost: false,
            recurrenceDay: 1,
            recurrenceMonth: null,
            createdAt: now + 591,
            updatedAt: now + 591,
            deletedAt: null,
          },
          deletedJournals: [],
          deletedTransactions: [],
        },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(createPr8Plans.status, 200);
assert.equal(createPr8Plans.value.results[0].status, 'applied');
assert.equal(createPr8Plans.value.results[1].status, 'applied');

// Helper to build a full SyncPlannedPaymentPayload for occurrence_settle cursor updates
function makePlanPayload(targetPlanId, name, nextOccurrence, endDate = null) {
  return {
    id: targetPlanId,
    workplaceId: pubWpId,
    name,
    description: null,
    amount: 5000,
    currencyCode: 'INR',
    fxMode: null,
    destinationAmount: null,
    fromAccountId: accBankId,
    toAccountId: accFoodId,
    intervalN: 1,
    intervalType: 'MONTHLY',
    startDate: pr8Day1,
    endDate,
    nextOccurrence,
    status: 'ACTIVE',
    isAutoPost: false,
    recurrenceDay: 1,
    recurrenceMonth: null,
    createdAt: now + 590,
    updatedAt: now + 600,
    deletedAt: null,
  };
}

// 14a. Rule 1: Duplicate PLANNED generation -> planned_occurrence_converged with canonicalJournalId + accepted nextOccurrence
const jrnPlannedA1 = `jrn-pr8-p1-${randomUUID()}`;
const jrnPlannedA1Dup = `jrn-pr8-p1-dup-${randomUUID()}`;
const dupPlannedActId = randomUUID();

const genPlanned1 = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day1,
        journalId: jrnPlannedA1,
        status: 'PLANNED',
        amount: 5000,
        plannedPayment: makePlanPayload(pr8PlanA, 'PR8 Plan A', pr8Day4, pr8Day3), // Attempt to skip ungenerated occurrences -> server must cap to pr8Day2!
      }),
    ],
  },
  d1.deviceId,
);
assert.equal(genPlanned1.status, 200);
assert.equal(
  genPlanned1.value.results[0].status,
  'applied',
  JSON.stringify(genPlanned1.value.results[0]),
);

// Device 3 generates duplicate PLANNED for same (workplaceId, pr8PlanA, pr8Day1) with stale nextOccurrence
const dupPlannedPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        actionId: dupPlannedActId,
        planId: pr8PlanA,
        occurrenceDay: pr8Day1,
        journalId: jrnPlannedA1Dup,
        status: 'PLANNED',
        amount: 5000,
        plannedPayment: makePlanPayload(pr8PlanA, 'PR8 Plan A', pr8Day1, pr8Day3), // Stale cursor must not regress
      }),
    ],
  },
  d3.deviceId,
);
assert.equal(dupPlannedPush.status, 200);
assert.equal(dupPlannedPush.value.results[0].status, 'planned_occurrence_converged');
assert.equal(dupPlannedPush.value.results[0].canonicalJournalId, jrnPlannedA1);
assert.equal(dupPlannedPush.value.results[0].nextOccurrence, pr8Day2);

// Idempotent retry after lost response returns identical receipt verbatim
const dupPlannedRetry = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        actionId: dupPlannedActId,
        planId: pr8PlanA,
        occurrenceDay: pr8Day1,
        journalId: jrnPlannedA1Dup,
        status: 'PLANNED',
        amount: 5000,
      }),
    ],
  },
  d3.deviceId,
);
assert.equal(dupPlannedRetry.status, 200);
assert.equal(dupPlannedRetry.value.results[0].status, 'planned_occurrence_converged');
assert.equal(dupPlannedRetry.value.results[0].canonicalJournalId, jrnPlannedA1);

// 14b. Rule 2 & Rule 3 & Rule 4: Device 1 posts Day 2, Device 3 sends (i) late PLANNED -> converged to POSTED,
//      (ii) matching POSTED with reversed line order + new audit + new non-conflicting evidence -> converged & merged!
const jrnPostedD2Canon = `jrn-pr8-d2-canon-${randomUUID()}`;
const jrnLatePlannedD2 = `jrn-pr8-d2-late-${randomUUID()}`;
const jrnMatchPostedD2 = `jrn-pr8-d2-match-${randomUUID()}`;
const auditCanonD2 = `aud-pr8-canon-${randomUUID()}`;
const auditMergeD2 = `aud-pr8-merge-${randomUUID()}`;

const postDay2Canon = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day2,
        journalId: jrnPostedD2Canon,
        status: 'POSTED',
        amount: 5000,
        reverseTxOrder: false,
        extraMeta: {
          metaJson: {
            transactionCapture: {
              sources: [{ channel: 'sms', sourceId: 'sms-d1', fingerprint: 'fp-d1' }],
            },
          },
        },
        auditEvents: [
          {
            id: auditCanonD2,
            workplaceId: pubWpId,
            entityType: 'journal',
            entityId: jrnPostedD2Canon,
            action: 'CREATE',
            changes: JSON.stringify({ schemaVersion: 2, action: 'CREATE' }),
            timestamp: now + 610,
            createdAt: now + 610,
            source: 'app',
            eventType: 'journal.posted',
            correlationId: null,
          },
        ],
      }),
    ],
  },
  d1.deviceId,
);
assert.equal(postDay2Canon.status, 200);
assert.equal(postDay2Canon.value.results[0].status, 'applied');

const lateAndMatchPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day2,
        journalId: jrnLatePlannedD2,
        status: 'PLANNED',
        amount: 5000,
      }),
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day2,
        journalId: jrnMatchPostedD2,
        status: 'POSTED',
        amount: 5000,
        reverseTxOrder: true, // Reversed transaction line order + different tx IDs
        extraMeta: {
          referenceNumber: 'UTR-PR8-MERGE',
          metaJson: {
            transactionCapture: {
              sources: [
                { channel: 'sms', sourceId: 'sms-d1', fingerprint: 'fp-d1' }, // duplicate -> must not dupe
                { channel: 'notification', sourceId: 'notif-d3', fingerprint: 'fp-d3' }, // new -> must merge
              ],
            },
          },
        },
        auditEvents: [
          {
            id: auditMergeD2,
            workplaceId: pubWpId,
            entityType: 'journal',
            entityId: jrnMatchPostedD2,
            action: 'CREATE',
            changes: JSON.stringify({ schemaVersion: 2, action: 'CREATE' }),
            timestamp: now + 620,
            createdAt: now + 620,
            source: 'app',
            eventType: 'journal.posted',
            correlationId: null,
          },
        ],
      }),
    ],
  },
  d3.deviceId,
);
assert.equal(lateAndMatchPush.status, 200);
assert.equal(lateAndMatchPush.value.results[0].status, 'planned_occurrence_converged');
assert.equal(lateAndMatchPush.value.results[0].canonicalJournalId, jrnPostedD2Canon);
assert.equal(lateAndMatchPush.value.results[1].status, 'planned_occurrence_converged');
assert.equal(lateAndMatchPush.value.results[1].canonicalJournalId, jrnPostedD2Canon);
assert.equal(lateAndMatchPush.value.results[1].nextOccurrence, pr8Day3);

// Verify merged metadata & audit log on canonical journal (and no duplicate sources!)
const { data: canonMetaRows } = await admin
  .from('workplace_journal_metadata')
  .select('*')
  .eq('workplace_id', pubWpId)
  .eq('journal_id', jrnPostedD2Canon);
assert.equal(canonMetaRows.length, 1);
assert.equal(canonMetaRows[0].reference_number, 'UTR-PR8-MERGE');
const mergedSources = JSON.parse(canonMetaRows[0].metadata_json).transactionCapture.sources;
assert.equal(mergedSources.length, 2);

const { data: mergedAuditRows } = await admin
  .from('workplace_audit_logs')
  .select('id, entity_id')
  .eq('workplace_id', pubWpId)
  .in('id', [auditCanonD2, auditMergeD2]);
assert.equal(mergedAuditRows.length, 2);
assert.equal(mergedAuditRows.find(r => r.id === auditMergeD2).entity_id, jrnPostedD2Canon);

// 14c. Rule 5: Diverging POSTED on Day 2 (amount 5500 != 5000) -> planned_occurrence_diverged conflict
const jrnDivergeD2 = `jrn-pr8-d2-div-${randomUUID()}`;
const divergePush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day2,
        journalId: jrnDivergeD2,
        status: 'POSTED',
        amount: 5500,
      }),
    ],
  },
  d3.deviceId,
);
assert.equal(divergePush.status, 200);
assert.equal(divergePush.value.results[0].status, 'conflict');
assert.equal(divergePush.value.results[0].conflict.conflictReason, 'planned_occurrence_diverged');
assert.equal(divergePush.value.results[0].conflict.entityId, jrnPostedD2Canon);

// 14d. Rule 6: Schedule completion when settling Day 3 (endDate = pr8Day3) -> nextOccurrence = pr8Day4, status = COMPLETED
//      Also verify late PLANNED against SKIPPED returns SKIPPED as canonical.
const jrnSkippedD3 = `jrn-pr8-d3-skip-${randomUUID()}`;
const jrnLatePlannedD3 = `jrn-pr8-d3-late-${randomUUID()}`;
const skipAndComplete = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day3,
        journalId: jrnSkippedD3,
        status: 'SKIPPED',
        amount: 5000,
      }),
      makeOccSettleAction({
        planId: pr8PlanA,
        occurrenceDay: pr8Day3,
        journalId: jrnLatePlannedD3,
        status: 'PLANNED',
        amount: 5000,
      }),
    ],
  },
  d1.deviceId,
);
assert.equal(skipAndComplete.status, 200);
assert.equal(skipAndComplete.value.results[0].status, 'applied');
assert.equal(skipAndComplete.value.results[1].status, 'planned_occurrence_converged');
assert.equal(skipAndComplete.value.results[1].canonicalJournalId, jrnSkippedD3);
assert.equal(skipAndComplete.value.results[1].plannedPaymentStatus, 'COMPLETED');

const { data: completedPlan, error: completedPlanErr } = await admin
  .from('workplace_planned_payments')
  .select('next_occurrence_ms, status')
  .eq('workplace_id', pubWpId)
  .eq('id', pr8PlanA)
  .single();
assert.ifError(completedPlanErr);
assert.equal(completedPlan.next_occurrence_ms, pr8Day4);
assert.equal(completedPlan.status, 'COMPLETED');

// 14e. Rule 7: Distinct plannedPaymentId (pr8PlanB) settles separately even with identical amount, accounts, and occurrenceDay
const jrnPlanBD2 = `jrn-pr8-planb-d2-${randomUUID()}`;
const distinctPlanPush = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      makeOccSettleAction({
        planId: pr8PlanB,
        occurrenceDay: pr8Day2,
        journalId: jrnPlanBD2,
        status: 'POSTED',
        amount: 5000,
      }),
    ],
  },
  d3.deviceId,
);
assert.equal(distinctPlanPush.status, 200);
assert.equal(distinctPlanPush.value.results[0].status, 'applied');

console.log(
  'PR 8 live Planned Payment occurrence convergence, evidence/audit merge, idempotent retry, cursor completion, and distinct-plan checks passed.',
);

// 15. PR 9b: Cloud Workplace deletion lifecycle, 30-day retention lock, Owner restore before deadline,
//     post-deadline restore rejection, scheduled pg_cron job, and idempotent permanent purge.

// 15a. Non-owner (User B) and revoked Device (d2) cannot request deletion
const bReqDel = await rpc(
  b.session,
  'request_workplace_deletion',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: db.deviceId,
  },
  db.deviceId,
);
assert.equal(bReqDel.status, 403);
assert.equal(bReqDel.value.message, 'WORKPLACE_ACCESS_DENIED');

const revokedReqDel = await rpc(
  a.session,
  'request_workplace_deletion',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d2.deviceId,
  },
  d2.deviceId,
);
assert.equal(revokedReqDel.status, 403);

// 15b. Owner requests cloud deletion; repeated request is strictly idempotent and keeps original deadline
const delReq1 = await rpc(
  a.session,
  'request_workplace_deletion',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
  },
  d1.deviceId,
);
assert.equal(delReq1.status, 200);
assert.equal(delReq1.value.lifecycleStatus, 'deletion_pending');
assert.equal(delReq1.value.alreadyPending, false);
assert.ok(delReq1.value.deletionExpiresAt > delReq1.value.deletionRequestedAt);
const retentionMs = delReq1.value.deletionExpiresAt - delReq1.value.deletionRequestedAt;
assert.ok(
  Math.abs(retentionMs - 30 * 24 * 60 * 60 * 1000) < 5000,
  `Unexpected retention window: ${retentionMs}`,
);

const delReq2 = await rpc(
  a.session,
  'request_workplace_deletion',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
  },
  d3.deviceId,
);
assert.equal(delReq2.status, 200);
assert.equal(delReq2.value.alreadyPending, true);
assert.equal(delReq2.value.deletionRequestedAt, delReq1.value.deletionRequestedAt);
assert.equal(delReq2.value.deletionExpiresAt, delReq1.value.deletionExpiresAt);

// 15c. Hidden from normal new-device selection, visible in Owner pending-deletion listing,
//      and locked across RLS + authorize + snapshot + push + pull + publish
const listWhilePending = await rpc(
  a.session,
  'list_owned_workplaces',
  listArgs(d1.deviceId),
  d1.deviceId,
);
assert.equal(listWhilePending.status, 200);
assert.equal(
  listWhilePending.value.workplaces.some(w => w.workplaceId === pubWpId),
  false,
);

const pendingList = await rpc(
  a.session,
  'list_pending_deletion_workplaces',
  { p_contract_version: 'workplace-sync.v1', p_origin_device_id: d3.deviceId },
  d3.deviceId,
);
assert.equal(pendingList.status, 200);
const pendingItem = pendingList.value.workplaces.find(w => w.workplaceId === pubWpId);
assert.ok(pendingItem);
assert.equal(pendingItem.lifecycleStatus, 'deletion_pending');
assert.equal(pendingItem.canRestore, true);
assert.equal(pendingItem.deletionExpiresAt, delReq1.value.deletionExpiresAt);

const bLifecycleStatus = await rpc(
  b.session,
  'get_workplace_lifecycle_status',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: db.deviceId,
  },
  db.deviceId,
);
assert.equal(bLifecycleStatus.status, 200);
assert.equal(bLifecycleStatus.value.lifecycleStatus, 'not_found');

// Direct RLS reads blocked while pending deletion
assert.equal(
  (await table(a.session, `workplaces?id=eq.${pubWpId}`, 'GET', undefined, d1.deviceId)).value
    .length,
  0,
);
assert.equal(
  (
    await table(
      a.session,
      `workplace_journals?workplace_id=eq.${pubWpId}`,
      'GET',
      undefined,
      d1.deviceId,
    )
  ).value.length,
  0,
);

// All sync/access/download/publish RPCs rejected with WORKPLACE_DELETION_PENDING
const authLocked = await rpc(
  a.session,
  'authorize_workplace_access',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
  },
  d3.deviceId,
);
assert.equal(authLocked.status, 400);
assert.ok(authLocked.value.message.startsWith('WORKPLACE_DELETION_PENDING:'));

const snapLocked = await rpc(
  a.session,
  'get_workplace_snapshot',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
  },
  d3.deviceId,
);
assert.equal(snapLocked.status, 400);
assert.ok(snapLocked.value.message.startsWith('WORKPLACE_DELETION_PENDING:'));

const pushLocked = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now + 700,
        baseRevisions: {},
        dependencies: [],
        payload: { auditEvents: [] },
        auditEvents: [],
      },
    ],
  },
  d3.deviceId,
);
assert.equal(pushLocked.status, 400);
assert.ok(pushLocked.value.message.startsWith('WORKPLACE_DELETION_PENDING:'));

const pullLocked = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_after_seq: 0,
    p_limit: 10,
  },
  d3.deviceId,
);
assert.equal(pullLocked.status, 400);
assert.ok(pullLocked.value.message.startsWith('WORKPLACE_DELETION_PENDING:'));

const pubLocked = await rpc(
  a.session,
  'begin_workplace_publish',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d3.deviceId,
    p_idempotency_key: `pub-${randomUUID()}`,
    p_client_schema_version: clientSchemaVersion,
    p_client_app_version: '1.0.1',
    p_client_published_at_ms: now + 700,
    p_workplace: {
      id: pubWpId,
      name: 'Locked',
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
  d3.deviceId,
);
assert.equal(pubLocked.status, 400);
assert.ok(pubLocked.value.message.startsWith('WORKPLACE_DELETION_PENDING:'));

// 15d. Restore before expiry: non-owner denied; Owner restores -> re-enables normal listing & sync
const bRestore = await rpc(
  b.session,
  'restore_workplace',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: db.deviceId,
  },
  db.deviceId,
);
assert.equal(bRestore.status, 403);

const ownerRestore = await rpc(
  a.session,
  'restore_workplace',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
  },
  d3.deviceId,
);
assert.equal(ownerRestore.status, 200);
assert.equal(ownerRestore.value.lifecycleStatus, 'active');
assert.equal(ownerRestore.value.restored, true);

const listAfterRestore = await rpc(
  a.session,
  'list_owned_workplaces',
  listArgs(d3.deviceId),
  d3.deviceId,
);
assert.equal(
  listAfterRestore.value.workplaces.some(w => w.workplaceId === pubWpId),
  true,
);

const pullAfterRestore = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_after_seq: 0,
    p_limit: 5,
  },
  d3.deviceId,
);
assert.equal(pullAfterRestore.status, 200);

// 15e. Restore at/after server-side deadline is rejected even before the purge job runs
const delReqAgain = await rpc(
  a.session,
  'request_workplace_deletion',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d1.deviceId,
  },
  d1.deviceId,
);
assert.equal(delReqAgain.status, 200);

assert.ifError(
  (
    await admin
      .from('workplaces')
      .update({
        deletion_requested_at: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString(),
        deletion_expires_at: new Date(Date.now() - 1000).toISOString(),
      })
      .eq('id', pubWpId)
  ).error,
);

const restoreExpired = await rpc(
  a.session,
  'restore_workplace',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
  },
  d3.deviceId,
);
assert.equal(restoreExpired.status, 400);
assert.ok(restoreExpired.value.message.startsWith('WORKPLACE_DELETION_EXPIRED:'));

const pullExpired = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
    p_after_seq: 0,
    p_limit: 5,
  },
  d3.deviceId,
);
assert.equal(pullExpired.status, 400);
assert.ok(pullExpired.value.message.startsWith('WORKPLACE_DELETION_EXPIRED:'));

// 15f. Authenticated users cannot call purge_expired_workplaces; service_role purge removes ALL cloud data and is idempotent
const authPurgeAttempt = await rpc(
  a.session,
  'purge_expired_workplaces',
  { p_batch_limit: 10 },
  d1.deviceId,
);
assert.ok(authPurgeAttempt.status === 401 || authPurgeAttempt.status === 403);

const purgeRes1 = await admin.rpc('purge_expired_workplaces', { p_batch_limit: 10 });
assert.ifError(purgeRes1.error);
assert.equal(purgeRes1.data.purgedCount, 1);
assert.deepEqual(purgeRes1.data.purgedWorkplaceIds, [pubWpId]);

for (const tbl of [
  'workplaces',
  'workplace_memberships',
  'workplace_settings',
  'workplace_accounts',
  'workplace_journals',
  'workplace_transactions',
  'workplace_people',
  'workplace_audit_logs',
  'workplace_sync_events',
]) {
  const col = tbl === 'workplaces' ? 'id' : 'workplace_id';
  const { data: remaining, error: remErr } = await admin.from(tbl).select('*').eq(col, pubWpId);
  assert.ifError(remErr);
  assert.equal(remaining.length, 0, `Expected 0 rows in ${tbl} after purge`);
}

// Retrying purge is safe and idempotent
const purgeRes2 = await admin.rpc('purge_expired_workplaces', { p_batch_limit: 10 });
assert.ifError(purgeRes2.error);
assert.equal(purgeRes2.data.purgedCount, 0);

// Offline device checking lifecycle status after permanent purge gets not_found
const statusAfterPurge = await rpc(
  a.session,
  'get_workplace_lifecycle_status',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: pubWpId,
    p_origin_device_id: d3.deviceId,
  },
  d3.deviceId,
);
assert.equal(statusAfterPurge.status, 200);
assert.equal(statusAfterPurge.value.lifecycleStatus, 'not_found');

// Verify automatic pg_cron purge job is scheduled, active, and documents bounded 60-minute delay
const scheduleStatus = await admin.rpc('get_workplace_purge_schedule_status');
assert.ifError(scheduleStatus.error);
assert.equal(scheduleStatus.data.scheduled, true);
assert.equal(scheduleStatus.data.active, true);
assert.equal(scheduleStatus.data.jobName, 'purge-expired-cloud-workplaces');
assert.equal(scheduleStatus.data.schedule, '15 * * * *');
assert.equal(scheduleStatus.data.retentionDays, 30);
assert.equal(scheduleStatus.data.maxPurgeDelayMinutes, 60);

console.log(
  'PR 9b live cloud Workplace deletion, idempotent lock, Owner restore, deadline enforcement, scheduled pg_cron job (<=60m bounded purge delay), and permanent purge checks passed.',
);

// 16. Compatibility at the schema 45 rollout floor.
const compatMatrix = await rpc(a.session, 'get_sync_compatibility_matrix', {}, d1.deviceId);
assert.equal(compatMatrix.status, 200);
assert.equal(compatMatrix.value.currentContractVersion, 'workplace-sync.v1');
assert.deepEqual(compatMatrix.value.supportedContractVersions, ['workplace-sync.v1']);
assert.equal(compatMatrix.value.minSupportedClientSchemaVersion, 45);
assert.equal(compatMatrix.value.currentClientSchemaVersion, 45);
assert.equal(compatMatrix.value.retentionDays, 30);
assert.equal(compatMatrix.value.maxPurgeDelayMinutes, 60);

// Schema 45 can list, push and pull using workplace-sync.v1.
const v45List = await rpc(
  a.session,
  'list_owned_workplaces',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_client_app_version: '1.0.0',
  },
  d1.deviceId,
);
assert.equal(v45List.status, 200);
assert.equal(
  v45List.value.workplaces.some(w => w.workplaceId === workplaceId),
  true,
);

const v45AuditId = `aud-compat-v45-${randomUUID()}`;
const v45Push = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: workplaceId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: clientSchemaVersion,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now + 900,
        baseRevisions: {},
        dependencies: [],
        payload: { auditEvents: [] },
        auditEvents: [
          {
            id: v45AuditId,
            workplaceId,
            entityType: 'workplace',
            entityId: workplaceId,
            action: 'UPDATE',
            changes: JSON.stringify({ schemaVersion: 2, action: 'UPDATE' }),
            timestamp: now + 900,
            createdAt: now + 900,
            source: 'app',
            eventType: 'workplace.updated',
            correlationId: null,
          },
        ],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(v45Push.status, 200);
assert.equal(v45Push.value.results[0].status, 'applied');

const v45Pull = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: workplaceId,
    p_origin_device_id: d1.deviceId,
    p_after_seq: v45Push.value.results[0].serverSeq - 1,
    p_limit: 1,
  },
  d1.deviceId,
);
assert.equal(v45Pull.status, 200);
assert.equal(v45Pull.value.entries[0].actionId, v45Push.value.results[0].actionId);

// Schema 44 is immediately below the floor. An unknown protocol is also rejected.
const v44List = await rpc(
  a.session,
  'list_owned_workplaces',
  {
    p_contract_version: 'workplace-sync.v1',
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: 44,
  },
  d1.deviceId,
);
assert.equal(v44List.status, 400);
assert.equal(v44List.value.message, 'CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=45');

const v44Push = await rpc(
  a.session,
  'push_workplace_actions',
  {
    p_contract_version: 'workplace-sync.v1',
    p_workplace_id: workplaceId,
    p_origin_device_id: d1.deviceId,
    p_client_schema_version: 44,
    p_actions: [
      {
        actionId: randomUUID(),
        kind: 'audit.append',
        clientEditedAt: now + 910,
        baseRevisions: {},
        dependencies: [],
        payload: { auditEvents: [] },
        auditEvents: [],
      },
    ],
  },
  d1.deviceId,
);
assert.equal(v44Push.status, 400);
assert.equal(v44Push.value.message, 'CLIENT_SCHEMA_VERSION_UNSUPPORTED:min=45');

const v2Pull = await rpc(
  a.session,
  'pull_workplace_changes',
  {
    p_contract_version: 'workplace-sync.v2',
    p_workplace_id: workplaceId,
    p_origin_device_id: d1.deviceId,
    p_after_seq: 0,
    p_limit: 10,
  },
  d1.deviceId,
);
assert.equal(v2Pull.status, 400);
assert.equal(v2Pull.value.message, 'CONTRACT_VERSION_UNSUPPORTED');

console.log(
  'Schema 45 compatibility, sync and unsupported schema/protocol rejection checks passed.',
);

// 17. Realtime uses a data-free hint table; the full event feed still requires the enrolled Device header.
let nonOwnerReceivedHint = false;
let resolveOwnerHint;
let ownerHintTimeout;
let expectedHintSeq = null;
const ownerHintReceived = new Promise(resolve => {
  resolveOwnerHint = resolve;
});

async function subscribeToHints(client, channelName, onInsert) {
  let channel;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('Realtime hint subscription timed out')),
      10_000,
    );
    channel = client
      .channel(channelName)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'workplace_sync_hints',
          filter: `workplace_id=eq.${workplaceId}`,
        },
        onInsert,
      )
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          clearTimeout(timeout);
          reject(new Error(`Realtime hint subscription failed: ${status}`));
        }
      });
  });
  return channel;
}

const ownerHintChannel = await subscribeToHints(
  a.client,
  `sync-hints-owner:${workplaceId}`,
  payload => {
    if (expectedHintSeq !== null && Number(payload.new.server_seq) === expectedHintSeq) {
      resolveOwnerHint(payload);
    }
  },
);
const nonOwnerHintChannel = await subscribeToHints(
  b.client,
  `sync-hints-non-owner:${workplaceId}`,
  () => {
    nonOwnerReceivedHint = true;
  },
);

try {
  const { data: latestEvent, error: latestEventError } = await admin
    .from('workplace_sync_events')
    .select('server_seq')
    .eq('workplace_id', workplaceId)
    .order('server_seq', { ascending: false })
    .limit(1)
    .maybeSingle();
  assert.ifError(latestEventError);
  const hintSeq = Number(latestEvent?.server_seq ?? 0) + 1;
  expectedHintSeq = hintSeq;
  const hintActionId = randomUUID();
  const insertHintEvent = await admin.from('workplace_sync_events').insert({
    workplace_id: workplaceId,
    server_seq: hintSeq,
    action_id: hintActionId,
    kind: 'audit.append',
    acting_user_id: d1.userId,
    origin_device_id: d1.deviceId,
    client_edited_at_ms: now + 2_000,
    server_accepted_at_ms: now + 2_000,
    revisions_json: {},
    entities_json: { privateMarker: 'must-not-appear-in-hint' },
    tombstones_json: [],
    audit_logs_json: [],
  });
  assert.ifError(insertHintEvent.error);

  const ownerPayload = await Promise.race([
    ownerHintReceived,
    new Promise((_, reject) => {
      ownerHintTimeout = setTimeout(
        () => reject(new Error('Owner did not receive a Realtime hint')),
        10_000,
      );
    }),
  ]);
  clearTimeout(ownerHintTimeout);
  assert.equal(ownerPayload.new.workplace_id, workplaceId);
  assert.equal(Number(ownerPayload.new.server_seq), hintSeq);
  assert.deepEqual(Object.keys(ownerPayload.new).sort(), [
    'created_at',
    'server_seq',
    'workplace_id',
  ]);
  assert.equal(JSON.stringify(ownerPayload).includes('must-not-appear-in-hint'), false);

  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(nonOwnerReceivedHint, false);

  const ownerFeedWithoutDevice = await table(
    a.session,
    `workplace_sync_events?workplace_id=eq.${workplaceId}&server_seq=eq.${hintSeq}`,
  );
  assert.equal(ownerFeedWithoutDevice.value.length, 0);
  const ownerFeedWithDevice = await table(
    a.session,
    `workplace_sync_events?workplace_id=eq.${workplaceId}&server_seq=eq.${hintSeq}`,
    'GET',
    undefined,
    d1.deviceId,
  );
  assert.equal(ownerFeedWithDevice.value.length, 1);
  const nonOwnerHints = await table(
    b.session,
    `workplace_sync_hints?workplace_id=eq.${workplaceId}&server_seq=eq.${hintSeq}`,
  );
  assert.equal(nonOwnerHints.value.length, 0);
} finally {
  clearTimeout(ownerHintTimeout);
  await Promise.all([
    a.client.removeChannel(ownerHintChannel),
    b.client.removeChannel(nonOwnerHintChannel),
  ]);
}

console.log(
  'Realtime hint delivery, hint-only payload, owner isolation, and device-gated full-feed checks passed.',
);
