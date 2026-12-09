import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rpcSignatures = [
  [
    'publish_workplace',
    'p_workplace_id uuid, p_origin_device_id uuid, p_records jsonb default',
  ],
  [
    'get_workplace_snapshot',
    'p_workplace_id uuid, p_origin_device_id uuid, p_after_key text default null, p_limit integer default 500',
  ],
  [
    'get_workplace_audit_page',
    'p_workplace_id uuid, p_origin_device_id uuid, p_checkpoint bigint, p_after_seq bigint default 0, p_after_id text default null, p_limit integer default 500',
  ],
  [
    'push_workplace_actions',
    'p_workplace_id uuid, p_origin_device_id uuid, p_actions jsonb',
  ],
  [
    'pull_workplace_changes',
    'p_workplace_id uuid, p_origin_device_id uuid, p_after_seq bigint default 0, p_limit integer default 100',
  ],
];

export async function runProtocolAndRealtimeChecks(ctx, state) {
  const { owner, ownerDevice, secondDevice, other, otherDevice, workplaceId } = state;

  const publishedRetry = await ctx.rpc(owner.session, 'publish_workplace', {
    p_workplace_id: workplaceId,
    p_origin_device_id: ownerDevice.deviceId,
    p_records: [],
    p_audit_events: [],
  });
  assert.equal(publishedRetry.status, 200, JSON.stringify(publishedRetry.value));
  assert.equal(publishedRetry.value.alreadyPublished, true);
  assert.equal(publishedRetry.value.currentCheckpoint, 1);
  assert.equal(publishedRetry.value.workplaceId, workplaceId);

  // API-05: second-device owner retry is idempotent and cannot rewrite records.
  const secondDeviceRetry = await ctx.rpc(owner.session, 'publish_workplace', {
    p_workplace_id: workplaceId,
    p_origin_device_id: secondDevice.deviceId,
    p_records: [{ recordKey: 'account:ignored', payload: { amount: 999 } }],
    p_audit_events: [],
  });
  assert.equal(secondDeviceRetry.status, 200, JSON.stringify(secondDeviceRetry.value));
  assert.equal(secondDeviceRetry.value.alreadyPublished, true);
  assert.equal(secondDeviceRetry.value.workplaceId, workplaceId);
  assert.equal(secondDeviceRetry.value.currentCheckpoint, 1);
  assert.equal(secondDeviceRetry.value.recordCount, 1);
  const { data: ignoredRecord, error: ignoredRecordError } = await ctx.admin
    .from('workplace_records')
    .select('record_key')
    .eq('workplace_id', workplaceId)
    .eq('record_key', 'account:ignored')
    .maybeSingle();
  assert.ifError(ignoredRecordError);
  assert.equal(ignoredRecord, null, 'An idempotent publish retry must not rewrite records.');

  const otherPublish = await ctx.rpc(other.session, 'publish_workplace', {
    p_workplace_id: workplaceId,
    p_origin_device_id: otherDevice.deviceId,
    p_records: [],
    p_audit_events: [],
  });
  assert.equal(otherPublish.status, 403);
  assert.match(JSON.stringify(otherPublish.value), /WORKPLACE_ACCESS_DENIED/);

  for (const resource of [
    'workplace_records',
    'workplace_audit_events',
  ]) {
    const response = await ctx.table(
      owner.session,
      `${resource}?workplace_id=eq.${workplaceId}`,
      'GET',
      undefined,
      ownerDevice.deviceId,
    );
    assert.ok(response.status >= 400, `Direct REST reads must be disabled for ${resource}.`);
  }

  const directWrite = await ctx.table(
    owner.session,
    'workplace_records',
    'POST',
    {
      workplace_id: workplaceId,
      record_key: 'account:rest-write',
      revision: 1,
      server_seq: 1,
      updated_at_ms: Date.now(),
      payload: { amount: 1 },
    },
    ownerDevice.deviceId,
  );
  assert.ok(directWrite.status >= 400, 'Clients must not write workplace_records through REST.');

  const membershipWrite = await ctx.table(
    other.session,
    'workplace_memberships',
    'POST',
    {
      workplace_id: workplaceId,
      user_id: other.userId,
      role: 'owner',
    },
    otherDevice.deviceId,
  );
  assert.ok(
    membershipWrite.status >= 400,
    'Clients must not write workplace_memberships through REST.',
  );

  const ownHints = await ctx.table(
    owner.session,
    `workplace_sync_hints?workplace_id=eq.${workplaceId}&select=server_seq`,
  );
  assert.equal(ownHints.status, 200, JSON.stringify(ownHints.value));
  assert.deepEqual(ownHints.value.map(hint => hint.server_seq), [1]);

  const otherHints = await ctx.table(
    other.session,
    `workplace_sync_hints?workplace_id=eq.${workplaceId}&select=server_seq`,
  );
  assert.equal(otherHints.status, 200);
  assert.deepEqual(otherHints.value, []);

  // API-19: live Realtime WebSocket hints must deliver only to the Workplace owner.
  const ownerReceived = [];
  const otherReceived = [];
  const subscribeHints = (client, channelName, bucket) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${channelName} subscription timed out`)), 10_000);
      client
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'workplace_sync_hints',
            filter: `workplace_id=eq.${workplaceId}`,
          },
          payload => bucket.push(payload.new),
        )
        .subscribe(status => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timer);
            resolve();
          }
        });
    });

  try {
    await Promise.all([
      subscribeHints(owner.client, `hints-owner-${workplaceId}`, ownerReceived),
      subscribeHints(other.client, `hints-other-${workplaceId}`, otherReceived),
    ]);
    // Realtime publication can lag briefly right after `supabase db reset`; retry the
    // real push a bounded number of times so the check proves live delivery, not timing.
    let lastSeq = 1;
    for (let attempt = 0; attempt < 3 && ownerReceived.length === 0; attempt += 1) {
      const pushForHint = await ctx.push(owner, ownerDevice, workplaceId, [
        {
          actionId: ctx.randomUUID(),
          clientEditedAt: Date.now(),
          writes: [
            {
              recordKey: `account:realtime-hint-${attempt}`,
              baseRevision: null,
              deleted: false,
              payload: { amount: 42 + attempt },
            },
          ],
        },
      ]);
      assert.equal(pushForHint.status, 200, JSON.stringify(pushForHint.value));
      lastSeq = pushForHint.value.results?.[0]?.serverSeq ?? lastSeq;

      const deadline = Date.now() + 8_000;
      while (ownerReceived.length === 0 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    assert.ok(ownerReceived.length >= 1, 'Owner must receive live Realtime hint on push.');
    assert.equal(ownerReceived[0].workplace_id, workplaceId);
    assert.ok(
      ownerReceived.some(hint => hint.server_seq === lastSeq),
      `Owner must receive hint for pushed server_seq ${lastSeq}.`,
    );
    assert.deepEqual(otherReceived, [], 'Foreign user must not receive live Realtime hints.');
    const { data: storedHints, error: storedHintsError } = await ctx.admin
      .from('workplace_sync_hints')
      .select('server_seq')
      .eq('workplace_id', workplaceId);
    assert.ifError(storedHintsError);
    assert.deepEqual(storedHints.map(hint => hint.server_seq), [lastSeq]);
  } finally {
    await owner.client.removeAllChannels();
    await other.client.removeAllChannels();
  }

  const fallbackId = ctx.randomUUID();
  await ctx.publish(owner, ownerDevice, {
    workplaceId: fallbackId,
    records: [{ recordKey: 'account:only', payload: { amount: 2 } }],
  });
  const owned = await ctx.rpc(
    owner.session,
    'list_cloud_workplaces',
    { p_origin_device_id: ownerDevice.deviceId },
    ownerDevice.deviceId,
  );
  const fallback = owned.value.workplaces.find(item => item.workplaceId === fallbackId);
  assert.deepEqual(
    {
      name: fallback.name,
      icon: fallback.icon,
      defaultCurrencyCode: fallback.defaultCurrencyCode,
    },
    {
      name: 'Workplace',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
    },
  );
  assert.equal(fallback.workplaceId, fallbackId);

  const deniedHints = await ctx.table(
    other.session,
    `workplace_sync_hints?workplace_id=eq.${fallbackId}&select=server_seq`,
  );
  assert.equal(deniedHints.status, 200);
  assert.deepEqual(deniedHints.value, []);

  const migration = readFileSync(
    'supabase/migrations/20261212000000_workplace_sync.sql',
    'utf8',
  );
  for (const [name, signature] of rpcSignatures) {
    const declaration = migration.match(
      new RegExp(`create function public\\.${name}\\s*\\(([\\s\\S]*?)\\)\\s*returns`, 'i'),
    );
    assert.ok(declaration, `Missing public RPC ${name}.`);
    assert.match(declaration[1].replace(/\s+/g, ' ').toLowerCase(), new RegExp(signature, 'i'));
    assert.doesNotMatch(declaration[1], /incarnation/i);
  }

  assert.match(migration, /create table public\.workplace_records\s*\(/i);
  assert.match(migration, /create table public\.workplace_audit_events\s*\(/i);
  assert.doesNotMatch(migration, /workplace_sync_events|workplace_conflict_receipts|rejected_dependency|incarnation/i);
  assert.match(migration, /alter table public\.workplace_records enable row level security/i);
  assert.match(
    migration,
    /revoke all on public\.devices,[\s\S]*?from anon, authenticated;/i,
  );
  assert.doesNotMatch(migration, /server_created_at|server_updated_at|v_bad_ref|v_key/i);
  assert.match(migration, /create extension if not exists pg_cron/i);
  assert.match(migration, /cron\.schedule\(/i);

  const config = readFileSync('supabase/config.toml', 'utf8');
  assert.doesNotMatch(config, /^\[db\.network_restrictions\]/m);

  return { fallbackId, otherDevice };
}
