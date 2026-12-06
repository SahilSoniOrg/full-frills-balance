import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
export async function runProtocolAndRealtimeChecks(ctx, state) {
  const { admin, rpc, table } = ctx;
  const { a, b, d1, workplaceId, now } = state;
  // Verify the version-free RPC and uniform write bundle contract.
  const protocolList = await rpc(
    a.session,
    'list_owned_workplaces',
    {
      p_origin_device_id: d1.deviceId,
    },
    d1.deviceId,
  );
  assert.equal(protocolList.status, 200);
  assert.equal(Object.hasOwn(protocolList.value, 'contractVersion'), false);
  assert.equal(
    protocolList.value.workplaces.some(w => w.workplaceId === workplaceId),
    true,
  );
  const protocolAuditId = `aud-compat-protocol-${randomUUID()}`;
  const protocolPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 900,
          baseRevisions: {},
          dependencies: [],
          tombstones: [],
          occurrenceClaims: [],
          auditEvents: [
            {
              id: protocolAuditId,
              workplaceId,
              entityType: 'workplace',
              entityId: workplaceId,
              action: 'UPDATE',
              changes: JSON.stringify({
                schemaVersion: 2,
                action: 'UPDATE',
              }),
              timestamp: now + 900,
              createdAt: now + 900,
              source: 'app',
              eventType: 'workplace.updated',
              correlationId: null,
            },
          ],
          entities: {},
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(protocolPush.status, 200);
  assert.deepEqual(Object.keys(protocolPush.value).sort(), ['results', 'workplaceId']);
  const protocolResult = protocolPush.value.results[0];
  assert.equal(protocolResult.status, 'applied');
  assert.deepEqual(Object.keys(protocolResult).sort(), [
    'acceptedAuditIds',
    'actionId',
    'actingUserId',
    'newRevisions',
    'occurrenceResolutions',
    'serverAcceptedAt',
    'serverSeq',
    'status',
  ].sort());
  assert.deepEqual(protocolResult.occurrenceResolutions, []);
  const protocolPull = await rpc(
    a.session,
    'pull_workplace_changes',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: d1.deviceId,
      p_after_seq: protocolPush.value.results[0].serverSeq - 1,
      p_limit: 1,
    },
    d1.deviceId,
  );
  assert.equal(protocolPull.status, 200);
  assert.equal(protocolPull.value.entries[0].actionId, protocolPush.value.results[0].actionId);
  assert.deepEqual(Object.keys(protocolPull.value.entries[0]).sort(), [
    'actionId',
    'actingUserId',
    'auditLogs',
    'clientEditedAt',
    'entities',
    'occurrenceResolutions',
    'originDeviceId',
    'revisions',
    'serverAcceptedAt',
    'serverSeq',
    'tombstones',
  ].sort());
  assert.equal(Object.hasOwn(protocolPull.value.entries[0], 'kind'), false);

  const legacyAction = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 901,
          baseRevisions: {},
          dependencies: [],
          entities: {},
          tombstones: [],
          auditEvents: [],
          kind: 'audit.append',
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(legacyAction.status, 200);
  assert.equal(legacyAction.value.results[0].status, 'rejected_validation');
  assert.equal(legacyAction.value.results[0].errorCode, 'INVALID_ACTION_PAYLOAD');
  const unknownEntity = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 902,
          baseRevisions: {},
          dependencies: [],
          entities: { removedSyncEntity: [] },
          tombstones: [],
          auditEvents: [],
          occurrenceClaims: [],
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(unknownEntity.status, 200);
  assert.equal(unknownEntity.value.results[0].status, 'rejected_validation');
  assert.equal(unknownEntity.value.results[0].errorCode, 'INVALID_ACTION_PAYLOAD');
  console.log('Uniform sync bundle and strict protocol checks passed.');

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
            reject(new Error(`Realtime hint subscription failed: ${error?.message ?? status}`));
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
      .order('server_seq', {
        ascending: false,
      })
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
      acting_user_id: d1.userId,
      origin_device_id: d1.deviceId,
      client_edited_at_ms: now + 2_000,
      server_accepted_at_ms: now + 2_000,
      revisions_json: {},
      entities_json: {
        privateMarker: 'must-not-appear-in-hint',
      },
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
