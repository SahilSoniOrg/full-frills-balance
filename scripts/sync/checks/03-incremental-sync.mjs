import assert from 'node:assert/strict';

export async function runIncrementalSyncChecks(ctx) {
  const user = await ctx.signUp();
  const device = await ctx.enroll(user);
  const workplaceId = ctx.randomUUID();

  const published = await ctx.publish(user, device, {
    workplaceId,
    records: [{ recordKey: `workplace:${workplaceId}`, payload: { name: 'Incremental' } }],
  });
  const incarnationId = published.incarnationId;

  const firstAction = {
    actionId: ctx.randomUUID(),
    clientEditedAt: 10_000,
    writes: [
      {
        recordKey: 'account:cash',
        baseRevision: null,
        deleted: false,
        payload: { accountType: 'cash', customField: { retained: true } },
      },
    ],
    auditEvents: [{ id: 'edit:cash', payload: { note: 'first accepted edit' } }],
  };

  const firstPush = await ctx.push(user, device, workplaceId, incarnationId, [firstAction]);
  assert.equal(firstPush.status, 200, JSON.stringify(firstPush.value));
  assert.equal(firstPush.value.results[0].status, 'applied');
  assert.equal(firstPush.value.results[0].serverSeq, 2);
  assert.equal(firstPush.value.results[0].actingUserId, user.userId);
  assert.deepEqual(firstPush.value.results[0].newRevisions, { 'account:cash': 1 });
  assert.deepEqual(firstPush.value.results[0].acceptedAuditIds, ['edit:cash']);

  const retry = await ctx.push(user, device, workplaceId, incarnationId, [firstAction]);
  assert.equal(retry.status, 200, JSON.stringify(retry.value));
  assert.equal(retry.value.results[0].status, 'duplicate_idempotent');
  assert.equal(retry.value.results[0].serverSeq, 2);

  // API-10: reusing an actionId with altered content must return duplicate_idempotent and not mutate accepted data.
  const reusedWithDifferentPayload = {
    ...firstAction,
    writes: [
      {
        recordKey: 'account:cash',
        baseRevision: null,
        deleted: false,
        payload: { accountType: 'cash', customField: { tampered: true } },
      },
    ],
  };
  const reusedPush = await ctx.push(user, device, workplaceId, incarnationId, [
    reusedWithDifferentPayload,
  ]);
  assert.equal(reusedPush.status, 200, JSON.stringify(reusedPush.value));
  assert.equal(reusedPush.value.results[0].status, 'duplicate_idempotent');
  assert.equal(reusedPush.value.results[0].serverSeq, 2);
  const { data: cashRow, error: cashRowErr } = await ctx.admin
    .from('workplace_records')
    .select('payload,revision')
    .eq('workplace_id', workplaceId)
    .eq('record_key', 'account:cash')
    .single();
  assert.ifError(cashRowErr);
  assert.equal(cashRow.revision, 1);
  assert.deepEqual(cashRow.payload, { accountType: 'cash', customField: { retained: true } });

  // API-13: invalid envelopes, duplicate keys, invalid base revisions, bad dependencies, bad audits,
  // and mixed valid+invalid batch must fail atomically without changing checkpoint or records.
  const invalidPushCases = [
    { label: 'empty actions', actions: [] },
    { label: 'missing writes and auditEvents', actions: [{ actionId: ctx.randomUUID(), clientEditedAt: 1 }] },
    {
      label: 'duplicate recordKey in writes',
      actions: [
        {
          actionId: ctx.randomUUID(),
          clientEditedAt: 1,
          writes: [
            { recordKey: 'account:dup', baseRevision: null, deleted: false, payload: {} },
            { recordKey: 'account:dup', baseRevision: null, deleted: false, payload: {} },
          ],
        },
      ],
    },
    {
      label: 'negative baseRevision',
      actions: [
        {
          actionId: ctx.randomUUID(),
          clientEditedAt: 1,
          writes: [{ recordKey: 'account:neg', baseRevision: -1, deleted: false, payload: {} }],
        },
      ],
    },
    {
      label: 'malformed dependency key',
      actions: [
        {
          actionId: ctx.randomUUID(),
          clientEditedAt: 1,
          dependencies: [' bad-dep '],
          writes: [{ recordKey: 'account:dep', baseRevision: null, deleted: false, payload: {} }],
        },
      ],
    },
    {
      label: 'malformed audit event',
      actions: [
        {
          actionId: ctx.randomUUID(),
          clientEditedAt: 1,
          writes: [{ recordKey: 'account:aud', baseRevision: null, deleted: false, payload: {} }],
          auditEvents: [{ id: '', payload: {} }],
        },
      ],
    },
    {
      label: 'valid action followed by malformed action in same batch',
      actions: [
        {
          actionId: ctx.randomUUID(),
          clientEditedAt: 1,
          writes: [{ recordKey: 'account:should-rollback', baseRevision: null, deleted: false, payload: {} }],
        },
        { actionId: ctx.randomUUID(), clientEditedAt: 'not-a-number', writes: [] },
      ],
    },
  ];
  for (const invalidCase of invalidPushCases) {
    const res = await ctx.push(user, device, workplaceId, incarnationId, invalidCase.actions);
    assert.ok(
      res.status >= 400,
      `push_workplace_actions must reject ${invalidCase.label}, got ${res.status}`,
    );
  }
  const { data: rollbackCheck, error: rollbackErr } = await ctx.admin
    .from('workplace_records')
    .select('record_key')
    .eq('workplace_id', workplaceId)
    .eq('record_key', 'account:should-rollback')
    .maybeSingle();
  assert.ifError(rollbackErr);
  assert.equal(rollbackCheck, null, 'Malformed action in batch must roll back earlier action in same RPC.');

  const secondAction = {
    actionId: ctx.randomUUID(),
    clientEditedAt: 11_000,
    writes: [
      {
        recordKey: 'account:card',
        baseRevision: null,
        deleted: false,
        payload: { accountType: 'card', display: 'opaque' },
      },
    ],
  };
  const secondPush = await ctx.push(user, device, workplaceId, incarnationId, [secondAction]);
  assert.equal(secondPush.status, 200, JSON.stringify(secondPush.value));
  assert.equal(secondPush.value.results[0].serverSeq, 3);

  const firstPage = await ctx.rpc(
    user.session,
    'pull_workplace_changes',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: incarnationId,
      p_after_seq: 0,
      p_limit: 1,
    },
    device.deviceId,
  );
  assert.equal(firstPage.status, 200, JSON.stringify(firstPage.value));
  assert.equal(firstPage.value.checkpoint, 3);
  assert.equal('latestSeq' in firstPage.value, false);
  assert.equal(firstPage.value.hasMore, true);
  assert.equal(firstPage.value.entries.length, 1);
  assert.equal(firstPage.value.entries[0].serverSeq, 2);
  assert.equal(firstPage.value.entries[0].clientEditedAt, 10_000);
  assert.equal(firstPage.value.entries[0].writes[0].recordKey, 'account:cash');
  assert.deepEqual(firstPage.value.entries[0].auditEvents.map(event => event.id), ['edit:cash']);

  // API-14: repeating a page returns identical deterministic results.
  const repeatedFirstPage = await ctx.rpc(
    user.session,
    'pull_workplace_changes',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: incarnationId,
      p_after_seq: 0,
      p_limit: 1,
    },
    device.deviceId,
  );
  assert.equal(repeatedFirstPage.status, 200, JSON.stringify(repeatedFirstPage.value));
  assert.deepEqual(repeatedFirstPage.value, firstPage.value);

  const secondPage = await ctx.rpc(
    user.session,
    'pull_workplace_changes',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: incarnationId,
      p_after_seq: firstPage.value.entries[0].serverSeq,
      p_limit: 1,
    },
    device.deviceId,
  );
  assert.equal(secondPage.status, 200, JSON.stringify(secondPage.value));
  assert.equal(secondPage.value.hasMore, false);
  assert.equal(secondPage.value.entries.length, 1);
  assert.equal(secondPage.value.entries[0].serverSeq, 3);
  assert.equal(secondPage.value.entries[0].writes[0].recordKey, 'account:card');

  // API-14: pulling at or past the final sequence returns empty entries and hasMore: false.
  const pastFinal = await ctx.rpc(
    user.session,
    'pull_workplace_changes',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: incarnationId,
      p_after_seq: 3,
      p_limit: 100,
    },
    device.deviceId,
  );
  assert.equal(pastFinal.status, 200, JSON.stringify(pastFinal.value));
  assert.equal(pastFinal.value.checkpoint, 3);
  assert.equal(pastFinal.value.hasMore, false);
  assert.deepEqual(pastFinal.value.entries, []);

  const snapshot = await ctx.rpc(
    user.session,
    'get_workplace_snapshot',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: incarnationId,
      p_limit: 500,
    },
    device.deviceId,
  );
  assert.equal(snapshot.status, 200, JSON.stringify(snapshot.value));
  assert.equal(snapshot.value.checkpoint, 3);
  assert.deepEqual(
    snapshot.value.records.map(record => record.recordKey),
    ['account:card', 'account:cash', `workplace:${workplaceId}`],
  );

  const { data: events, error } = await ctx.admin
    .from('workplace_sync_events')
    .select('server_seq,action_id')
    .eq('workplace_id', workplaceId)
    .order('server_seq');
  assert.ifError(error);
  assert.deepEqual(events.map(event => event.server_seq), [2, 3]);

  const { data: hints, error: hintsError } = await ctx.admin
    .from('workplace_sync_hints')
    .select('server_seq')
    .eq('workplace_id', workplaceId)
    .order('server_seq');
  assert.ifError(hintsError);
  assert.deepEqual(hints.map(hint => hint.server_seq), [3]);

  return { workplaceId, incarnationId, firstAction, secondAction };
}
