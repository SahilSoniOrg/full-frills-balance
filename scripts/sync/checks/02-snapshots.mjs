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
    },
    {
      label: 'padded recordKey',
      records: [{ recordKey: ' account:cash ', payload: {} }],
    },
    {
      label: 'duplicate recordKey',
      records: [
        { recordKey: 'account:dup', payload: { a: 1 } },
        { recordKey: 'account:dup', payload: { a: 2 } },
      ],
    },
    {
      label: 'missing payload field',
      records: [{ recordKey: 'account:no-payload' }],
    },
  ];
  for (const invalidCase of invalidPublishCases) {
    const rejectedId = ctx.randomUUID();
    const res = await ctx.rpc(user.session, 'publish_workplace', {
      p_workplace_id: rejectedId,
      p_origin_device_id: firstDevice.deviceId,
      p_attempt_id: ctx.randomUUID(),
      p_expected_record_keys: invalidCase.records.map(record => record.recordKey).filter(Boolean),
      p_records: invalidCase.records,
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
    assert.equal(
      partialRow,
      null,
      `Failed publish (${invalidCase.label}) must not leave partial Workplace.`,
    );
  }

  const staleWorkplaceId = ctx.randomUUID();
  const staleAttempt = ctx.randomUUID();
  const staleStage = await ctx.rpc(user.session, 'stage_workplace_publish_chunk', {
    p_workplace_id: staleWorkplaceId,
    p_origin_device_id: firstDevice.deviceId,
    p_attempt_id: staleAttempt,
    p_records: [
      {
        recordKey: `workplace:${staleWorkplaceId}`,
        payload: { name: 'Stale publish', defaultCurrencyCode: 'INR' },
      },
      { recordKey: 'account:deleted-later', payload: { name: 'Should not resurrect' } },
    ],
  });
  assert.equal(staleStage.status, 200, JSON.stringify(staleStage.value));
  const stalePublish = await ctx.rpc(user.session, 'publish_workplace', {
    p_workplace_id: staleWorkplaceId,
    p_origin_device_id: firstDevice.deviceId,
    p_attempt_id: staleAttempt,
    p_expected_record_keys: [`workplace:${staleWorkplaceId}`],
    p_records: [
      {
        recordKey: `workplace:${staleWorkplaceId}`,
        payload: { name: 'Stale publish', defaultCurrencyCode: 'INR' },
      },
    ],
  });
  assert.ok(stalePublish.status >= 400, JSON.stringify(stalePublish.value));
  assert.match(JSON.stringify(stalePublish.value), /INVALID_PUBLISH_MANIFEST/);
  const { data: staleRow, error: staleRowError } = await ctx.admin
    .from('workplaces')
    .select('id')
    .eq('id', staleWorkplaceId)
    .maybeSingle();
  assert.ifError(staleRowError);
  assert.equal(staleRow, null, 'Manifest mismatch must not commit a partial publication.');

  const isolatedAttempt = ctx.randomUUID();
  const isolatedPublish = await ctx.rpc(user.session, 'publish_workplace', {
    p_workplace_id: staleWorkplaceId,
    p_origin_device_id: firstDevice.deviceId,
    p_attempt_id: isolatedAttempt,
    p_expected_record_keys: [`workplace:${staleWorkplaceId}`],
    p_records: [
      {
        recordKey: `workplace:${staleWorkplaceId}`,
        payload: { name: 'Isolated publish', defaultCurrencyCode: 'INR' },
      },
    ],
  });
  assert.equal(isolatedPublish.status, 200, JSON.stringify(isolatedPublish.value));
  const { data: resurrected, error: resurrectedError } = await ctx.admin
    .from('workplace_records')
    .select('record_key')
    .eq('workplace_id', staleWorkplaceId)
    .eq('record_key', 'account:deleted-later')
    .maybeSingle();
  assert.ifError(resurrectedError);
  assert.equal(resurrected, null, 'A later attempt must not merge leftover staged records.');

  const workplaceId = ctx.randomUUID();
  const records = [
    {
      recordKey: `workplace:${workplaceId}`,
      payload: { name: 'Snapshot', defaultCurrencyCode: 'INR' },
    },
    { recordKey: 'account:cash', payload: { accountType: 'cash', amount: 'opaque-value' } },
    { recordKey: 'account:card', payload: { accountType: 'credit', labels: ['one', 'two'] } },
    { recordKey: 'audit_log:history-1', payload: { entityType: 'account', action: 'CREATE' } },
  ];

  const published = await ctx.publish(user, firstDevice, {
    workplaceId,
    records,
  });
  assert.equal(published.finalized.recordCount, records.length);

  const firstPages = [];
  let afterKey = null;
  let checkpoint = null;
  for (let pageNumber = 0; pageNumber < 6; pageNumber += 1) {
    const page = await ctx.rpc(
      user.session,
      'get_workplace_snapshot',
      {
        p_workplace_id: workplaceId,
        p_origin_device_id: firstDevice.deviceId,
        p_after_key: afterKey,
        p_limit: 1,
      },
      firstDevice.deviceId,
    );
    assert.equal(page.status, 200, JSON.stringify(page.value));
    checkpoint ??= page.value.checkpoint;
    assert.equal(page.value.checkpoint, checkpoint);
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

  // API-08: a foreign device must be rejected.
  const foreignSnap = await ctx.rpc(other.session, 'get_workplace_snapshot', {
    p_workplace_id: workplaceId,
    p_origin_device_id: otherDevice.deviceId,
  });
  assert.ok(foreignSnap.status === 401 || foreignSnap.status === 403);
  assert.match(JSON.stringify(foreignSnap.value), /WORKPLACE_ACCESS_DENIED/);

  const secondDeviceSnapshot = await ctx.rpc(
    user.session,
    'get_workplace_snapshot',
    {
      p_workplace_id: workplaceId,
      p_origin_device_id: secondDevice.deviceId,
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
  const deletePush = await ctx.push(user, firstDevice, workplaceId, [
    {
      actionId: ctx.randomUUID(),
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
  });
  assert.equal(tombstoneSnap.status, 200, JSON.stringify(tombstoneSnap.value));
  const cardRecord = tombstoneSnap.value.records.find(r => r.recordKey === 'account:card');
  assert.equal(cardRecord.deleted, true);
  assert.equal(cardRecord.revision, 2);
  assert.deepEqual(cardRecord.payload, { summary: 'Card archived' });

  const revokePublisher = await ctx.rpc(user.session, 'revoke_device', {
    p_origin_device_id: secondDevice.deviceId,
    p_target_device_id: firstDevice.deviceId,
  });
  assert.equal(revokePublisher.status, 200, JSON.stringify(revokePublisher.value));
  const { data: revokedWorkplace, error: revokedWorkplaceError } = await ctx.admin
    .from('workplaces')
    .select('owner_user_id, published_by_device_id')
    .eq('id', workplaceId)
    .maybeSingle();
  assert.ifError(revokedWorkplaceError);
  assert.equal(revokedWorkplace?.owner_user_id, user.userId);
  assert.equal(revokedWorkplace?.published_by_device_id, null);

  const status = () =>
    ctx.rpc(user.session, 'installation_status', {
      p_user_id: user.userId,
      p_installation_key: firstDevice.installationKey,
    });
  assert.equal((await status()).value, 'revoked');
  const registrations = await ctx.rpc(user.session, 'list_device_registrations', {
    p_origin_device_id: secondDevice.deviceId,
  });
  assert.equal(registrations.value.removed[0].deviceId, firstDevice.deviceId);
  assert.equal(registrations.value.removed[0].installationKey, undefined);
  const denied = await ctx.rpc(other.session, 'allow_device', {
    p_origin_device_id: otherDevice.deviceId,
    p_target_device_id: firstDevice.deviceId,
  });
  assert.notEqual(denied.status, 200);
  assert.equal((await status()).value, 'revoked');
  const approved = await ctx.rpc(user.session, 'allow_device', {
    p_origin_device_id: secondDevice.deviceId,
    p_target_device_id: firstDevice.deviceId,
  });
  assert.equal(approved.value, firstDevice.deviceId);
  assert.equal((await status()).value, 'review');
  const restored = await ctx.enroll(user, firstDevice.installationKey);
  assert.notEqual(restored.deviceId, firstDevice.deviceId);
  assert.equal(restored.reviewRequired, true);
  const origin = { p_origin_device_id: restored.deviceId };
  const blocked = await ctx.push(user, restored, workplaceId, [
    {
      actionId: ctx.randomUUID(),
      writes: [
        {
          recordKey: 'account:offline',
          deleted: false,
          payload: {},
          baseRevision: null,
        },
      ],
    },
  ]);
  assert.equal(blocked.value.message, 'INSTALLATION_REVIEW_REQUIRED');
  const preview = await ctx.rpc(user.session, 'device_review_records', {
    ...origin,
    p_workplace_id: workplaceId,
    p_keys: ['account:offline', 'account:card'],
  });
  assert.equal(preview.value['account:offline'], null);
  assert.equal(preview.value['account:card'].deleted, true);
  assert.equal(
    (await ctx.rpc(user.session, 'finish_device_review', origin)).value,
    restored.deviceId,
  );
  assert.equal((await status()).value, 'active');

  return { user, firstDevice, secondDevice, workplaceId, checkpoint };
}
