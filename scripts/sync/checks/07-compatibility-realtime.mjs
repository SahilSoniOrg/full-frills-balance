import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function runCompatibilityAndRealtimeChecks(ctx, state) {
  const { clientSchemaVersion, admin, rpc, table } = ctx;
  const { a, b, d1, workplaceId, now } = state;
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
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Postgres Changes subscription timed out: ${channelName}`)),
        10_000,
      );
      client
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
        .on('system', {}, payload => {
          // The channel can join before Postgres is ready to deliver changes.
          if (payload.extension !== 'postgres_changes') return;
          if (payload.status === 'ok') {
            clearTimeout(timeout);
            resolve();
          } else if (payload.status === 'error') {
            clearTimeout(timeout);
            reject(new Error(`Postgres Changes subscription failed: ${payload.message}`));
          }
        })
        .subscribe((status, error) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            clearTimeout(timeout);
            reject(
              new Error(`Realtime hint subscription failed: ${error?.message ?? status}`),
            );
          }
        });
    });
  }

  try {
    await subscribeToHints(a.client, `sync-hints-owner:${workplaceId}`, payload => {
      if (expectedHintSeq !== null && Number(payload.new.server_seq) === expectedHintSeq) {
        resolveOwnerHint(payload);
      }
    });
    await subscribeToHints(b.client, `sync-hints-non-owner:${workplaceId}`, () => {
      nonOwnerReceivedHint = true;
    });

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
    await Promise.all([a.client.removeAllChannels(), b.client.removeAllChannels()]);
  }

  console.log(
    'Realtime hint delivery, hint-only payload, owner isolation, and device-gated full-feed checks passed.',
  );
  return state;
}
