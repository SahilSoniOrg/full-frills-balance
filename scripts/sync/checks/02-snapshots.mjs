import assert from 'node:assert/strict';

export async function runSnapshotChecks(ctx) {
  const user = await ctx.signUp();
  const other = await ctx.signUp();
  const firstDevice = await ctx.enroll(user);
  const secondDevice = await ctx.enroll(user);
  const otherDevice = await ctx.enroll(other);

  // API-06: invalid publish inputs must fail atomically with no partial workplace created.
  const invalidPublishCases = [
    {
      label: 'empty recordKey',
      records: [{ recordKey: '', payload: {} }],
      auditEvents: [],
    },
    {
      label: 'padded recordKey',
      records: [{ recordKey: ' account:cash ', payload: {} }],
      auditEvents: [],
    },
    {
      label: 'duplicate recordKey',
      records: [
        { recordKey: 'account:dup', payload: { a: 1 } },
        { recordKey: 'account:dup', payload: { a: 2 } },
      ],
      auditEvents: [],
    },
    {
      label: 'missing payload field',
      records: [{ recordKey: 'account:no-payload' }],
      auditEvents: [],
    },
    {
      label: 'invalid audit id',
      records: [{ recordKey: 'account:valid', payload: {} }],
      auditEvents: [{ id: '', payload: {} }],
    },
    {
      label: 'mismatched historical user and device attribution',
      records: [{ recordKey: 'account:valid', payload: {} }],
      auditEvents: [
        {
          id: 'history:bad-pair',
          actingUserId: user.userId,
          originDeviceId: otherDevice.deviceId,
          payload: { event: 'mismatched' },
        },
      ],
    },
  ];
  for (const invalidCase of invalidPublishCases) {
    const rejectedId = ctx.randomUUID();
    const res = await ctx.rpc(user.session, 'publish_workplace', {
      p_workplace_id: rejectedId,
      p_origin_device_id: firstDevice.deviceId,
      p_incarnation_id: ctx.randomUUID(),
      p_records: invalidCase.records,
      p_audit_events: invalidCase.auditEvents,
    });
    assert.ok(
      res.status >= 400,
      `publish_workplace must reject ${invalidCase.label}, got ${res.status}`,
    );
    const { data: partialRow, error: partialErr } = await ctx.admin
      .from('workplaces')
      .select('id')
      .eq('id', rejectedId)
      .maybeSingle();
    assert.ifError(partialErr);
    assert.equal(partialRow, null, `Failed publish (${invalidCase.label}) must not leave partial Workplace.`);
  }

  const workplaceId = ctx.randomUUID();
  const records = [
    { recordKey: `workplace:${workplaceId}`, payload: { name: 'Snapshot', defaultCurrencyCode: 'INR' } },
    { recordKey: 'account:cash', payload: { accountType: 'cash', amount: 'opaque-value' } },
    { recordKey: 'account:card', payload: { accountType: 'credit', labels: ['one', 'two'] } },
  ];
  const auditEvents = [
    {
      id: 'history:a-known',
      actingUserId: user.userId,
      originDeviceId: firstDevice.deviceId,
      payload: { event: 'old edit', occurredAt: 1234 },
    },
    {
      id: 'history:m-tie',
      actingUserId: user.userId,
      originDeviceId: secondDevice.deviceId,
      payload: { event: 'same seq tie-break', occurredAt: 3456 },
    },
    {
      id: 'history:z-unknown',
      payload: { event: 'imported history', occurredAt: 5678 },
    },
  ];

  const published = await ctx.publish(user, firstDevice, {
    workplaceId,
    records,
    auditEvents,
  });
  const incarnationId = published.incarnationId;
  assert.equal(published.finalized.recordCount, records.length);
  assert.equal(published.finalized.auditCount, auditEvents.length);

  const firstPages = [];
  let afterKey = null;
  let checkpoint = null;
  for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
    const page = await ctx.rpc(
      user.session,
      'get_workplace_snapshot',
      {
        p_workplace_id: workplaceId,
        p_origin_device_id: firstDevice.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_after_key: afterKey,
        p_limit: 1,
      },
      firstDevice.deviceId,
    );
    assert.equal(page.status, 200, JSON.stringify(page.value));
    checkpoint ??= page.value.checkpoint;
    assert.equal(page.value.checkpoint, checkpoint);
    assert.equal(page.value.incarnationId, incarnationId);
    firstPages.push(...page.value.records);
    if (!page.value.hasMore) break;
    assert.ok(page.value.nextAfterKey);
    afterKey = page.value.nextAfterKey;
  }

  assert.equal(checkpoint, 1);
  assert.deepEqual(
    firstPages.map(record => record.recordKey),
    records.map(record => record.recordKey).sort(),
  );
  assert.ok(firstPages.every(record => record.revision === 1 && record.serverSeq === 1));
  assert.ok(firstPages.every(record => record.deleted === false));

  // API-08: stale incarnation and foreign device must be rejected.
  const staleIncarnationSnap = await ctx.rpc(user.session, 'get_workplace_snapshot', {
    p_workplace_id: workplaceId,
    p_origin_device_id: firstDevice.deviceId,
    p_expected_incarnation_id: ctx.randomUUID(),
  });
  assert.ok(staleIncarnationSnap.status >= 400);
  assert.match(JSON.stringify(staleIncarnationSnap.value), /WORKPLACE_INCARNATION_MISMATCH/);

  const foreignSnap = await ctx.rpc(other.session, 'get_workplace_snapshot', {
    p_workplace_id: workplaceId,
    p_origin_device_id: otherDevice.deviceId,
    p_expected_incarnation_id: incarnationId,
  });
  assert.ok(foreignSnap.status === 401 || foreignSnap.status === 403);
  assert.match(JSON.stringify(foreignSnap.value), /WORKPLACE_ACCESS_DENIED/);

  const secondDeviceSnapshot = await ctx.rpc(
    user.session,
    'get_workplace_snapshot',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: secondDevice.deviceId,
      p_expected_incarnation_id: incarnationId,
      p_limit: 500,
    },
    secondDevice.deviceId,
  );
  assert.equal(secondDeviceSnapshot.status, 200, JSON.stringify(secondDeviceSnapshot.value));
  assert.equal(secondDeviceSnapshot.value.checkpoint, checkpoint);
  assert.deepEqual(
    secondDeviceSnapshot.value.records,
    firstPages,
    'A second enrolled device must download the same checkpoint-pinned records.',
  );
  assert.deepEqual(
    secondDeviceSnapshot.value.records.find(record => record.recordKey === 'account:cash').payload,
    { accountType: 'cash', amount: 'opaque-value' },
  );

  // API-08: tombstoned records must appear in subsequent snapshots with deleted: true.
  const deletePush = await ctx.push(user, firstDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 2000,
      writes: [
        {
          recordKey: 'account:card',
          baseRevision: 1,
          deleted: true,
          payload: { summary: 'Card archived' },
        },
      ],
    },
  ]);
  assert.equal(deletePush.status, 200, JSON.stringify(deletePush.value));
  const tombstoneSnap = await ctx.rpc(user.session, 'get_workplace_snapshot', {
    p_workplace_id: workplaceId,
    p_origin_device_id: secondDevice.deviceId,
    p_expected_incarnation_id: incarnationId,
  });
  assert.equal(tombstoneSnap.status, 200, JSON.stringify(tombstoneSnap.value));
  const cardRecord = tombstoneSnap.value.records.find(r => r.recordKey === 'account:card');
  assert.equal(cardRecord.deleted, true);
  assert.equal(cardRecord.revision, 2);
  assert.deepEqual(cardRecord.payload, { summary: 'Card archived' });

  // API-09: multi-page audit read with tie-breaking at same serverSeq, plus stale checkpoint & incarnation checks.
  const auditPages = [];
  let afterSeq = 0;
  let afterId = null;
  for (let pageNumber = 0; pageNumber < 5; pageNumber += 1) {
    const page = await ctx.rpc(
      user.session,
      'get_workplace_audit_page',
      {
        p_workplace_id: workplaceId,
        p_origin_device_id: secondDevice.deviceId,
        p_expected_incarnation_id: incarnationId,
        p_checkpoint: checkpoint,
        p_after_seq: afterSeq,
        p_after_id: afterId,
        p_limit: 1,
      },
      secondDevice.deviceId,
    );
    assert.equal(page.status, 200, JSON.stringify(page.value));
    assert.equal(page.value.checkpoint, checkpoint);
    auditPages.push(...page.value.auditEvents);
    if (!page.value.hasMore) break;
    afterSeq = page.value.nextAfterSeq;
    afterId = page.value.nextAfterId;
  }

  assert.deepEqual(
    auditPages.map(event => event.id),
    ['history:a-known', 'history:m-tie', 'history:z-unknown'],
  );
  assert.ok(auditPages.every(event => event.serverSeq === 1));
  assert.equal(auditPages[0].actingUserId, user.userId);
  assert.equal(auditPages[0].originDeviceId, firstDevice.deviceId);
  assert.equal(auditPages[2].actingUserId, null);
  assert.equal(auditPages[2].originDeviceId, null);
  assert.deepEqual(auditPages[2].payload, auditEvents[2].payload);

  const badAuditCheckpoint = await ctx.rpc(user.session, 'get_workplace_audit_page', {
    p_workplace_id: workplaceId,
    p_origin_device_id: secondDevice.deviceId,
    p_expected_incarnation_id: incarnationId,
    p_checkpoint: 999,
  });
  assert.ok(badAuditCheckpoint.status >= 400);
  assert.match(JSON.stringify(badAuditCheckpoint.value), /INVALID_AUDIT_CHECKPOINT/);

  const badAuditIncarnation = await ctx.rpc(user.session, 'get_workplace_audit_page', {
    p_workplace_id: workplaceId,
    p_origin_device_id: secondDevice.deviceId,
    p_expected_incarnation_id: ctx.randomUUID(),
    p_checkpoint: checkpoint,
  });
  assert.ok(badAuditIncarnation.status >= 400);
  assert.match(JSON.stringify(badAuditIncarnation.value), /WORKPLACE_INCARNATION_MISMATCH/);

  return { user, firstDevice, secondDevice, workplaceId, incarnationId, checkpoint };
}
