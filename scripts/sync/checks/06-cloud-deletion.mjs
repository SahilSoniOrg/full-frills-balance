import assert from 'node:assert/strict';

export async function runCloudDeletionChecks(ctx) {
  const user = await ctx.signUp();
  const other = await ctx.signUp();
  const device = await ctx.enroll(user);
  const otherDevice = await ctx.enroll(other);

  const restorableId = ctx.randomUUID();
  const restorable = await ctx.publish(user, device, {
    workplaceId: restorableId,
    records: [
      {
        recordKey: `workplace:${restorableId}`,
        payload: { name: 'Restore me', icon: 'folder', defaultCurrencyCode: 'CAD' },
      },
      { recordKey: 'account:cash', payload: { amount: 10 } },
    ],
    auditEvents: [{ id: 'audit:restore', payload: { change: 'seed' } }],
  });
  const restorableIncarnationId = restorable.incarnationId;

  const request = async (workplaceId, incarnationId) =>
    ctx.rpc(
      user.session,
      'request_workplace_deletion',
      {
        p_workplace_id: workplaceId,
        p_origin_device_id: device.deviceId,
        p_expected_incarnation_id: incarnationId,
      },
      device.deviceId,
    );

  // API-15: foreign user cannot request deletion.
  const foreignDelete = await ctx.rpc(other.session, 'request_workplace_deletion', {
    p_workplace_id: restorableId,
    p_origin_device_id: otherDevice.deviceId,
    p_expected_incarnation_id: restorableIncarnationId,
  });
  assert.ok(foreignDelete.status === 401 || foreignDelete.status === 403);
  assert.match(JSON.stringify(foreignDelete.value), /WORKPLACE_ACCESS_DENIED/);

  const firstRequest = await request(restorableId, restorableIncarnationId);
  assert.equal(firstRequest.status, 200, JSON.stringify(firstRequest.value));
  assert.equal(firstRequest.value.lifecycleStatus, 'deletion_pending');
  assert.equal(firstRequest.value.alreadyPending, false);

  const retry = await request(restorableId, restorableIncarnationId);
  assert.equal(retry.status, 200, JSON.stringify(retry.value));
  assert.equal(retry.value.alreadyPending, true);
  assert.equal(retry.value.deletionRequestedAt, firstRequest.value.deletionRequestedAt);
  assert.equal(retry.value.deletionExpiresAt, firstRequest.value.deletionExpiresAt);

  // API-19: owner must not receive sync hints while deletion is pending.
  const pendingHints = await ctx.table(
    user.session,
    `workplace_sync_hints?workplace_id=eq.${restorableId}&select=server_seq`,
  );
  assert.equal(pendingHints.status, 200, JSON.stringify(pendingHints.value));
  assert.deepEqual(
    pendingHints.value,
    [],
    'workplace_sync_hints must be hidden while deletion is pending.',
  );

  const listed = await ctx.rpc(
    user.session,
    'list_cloud_workplaces',
    { p_origin_device_id: device.deviceId },
    device.deviceId,
  );
  assert.equal(listed.status, 200, JSON.stringify(listed.value));
  const pending = listed.value.workplaces.find(item => item.workplaceId === restorableId);
  assert.deepEqual(pending, {
    workplaceId: restorableId,
    incarnationId: restorableIncarnationId,
    name: 'Restore me',
    icon: 'folder',
    defaultCurrencyCode: 'CAD',
    updatedAt: firstRequest.value.deletionRequestedAt,
    currentCheckpoint: 1,
    publishedAt: pending.publishedAt,
    lifecycleStatus: 'deletion_pending',
    deletionRequestedAt: firstRequest.value.deletionRequestedAt,
    deletionExpiresAt: firstRequest.value.deletionExpiresAt,
    canRestore: true,
  });
  assert.equal(typeof pending.publishedAt, 'number');

  const status = await ctx.rpc(
    user.session,
    'get_workplace_lifecycle_status',
    { p_workplace_id: restorableId, p_origin_device_id: device.deviceId },
    device.deviceId,
  );
  assert.equal(status.status, 200);
  assert.equal(status.value.lifecycleStatus, 'deletion_pending');
  assert.equal(status.value.canRestore, true);

  const blockedSnapshot = await ctx.rpc(
    user.session,
    'get_workplace_snapshot',
    {
      p_workplace_id: restorableId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: restorableIncarnationId,
    },
    device.deviceId,
  );
  assert.notEqual(blockedSnapshot.status, 200);
  const snapshotError = JSON.stringify(blockedSnapshot.value);
  assert.ok(
    snapshotError.includes(String(firstRequest.value.deletionExpiresAt)),
    'get_workplace_snapshot must report deletionExpiresAt.',
  );
  assert.ok(
    !snapshotError.includes(String(firstRequest.value.deletionRequestedAt)),
    'get_workplace_snapshot must not report deletionRequestedAt as the pending timestamp.',
  );

  // API-15: push_workplace_actions and publish_workplace must be blocked while deletion is pending.
  const blockedPush = await ctx.push(user, device, restorableId, restorableIncarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: Date.now(),
      writes: [{ recordKey: 'account:blocked', baseRevision: null, deleted: false, payload: {} }],
    },
  ]);
  assert.notEqual(blockedPush.status, 200);
  assert.match(JSON.stringify(blockedPush.value), /WORKPLACE_DELETION_PENDING/);

  const blockedRepublish = await ctx.rpc(user.session, 'publish_workplace', {
    p_workplace_id: restorableId,
    p_origin_device_id: device.deviceId,
    p_incarnation_id: ctx.randomUUID(),
    p_records: [],
    p_audit_events: [],
  });
  assert.notEqual(blockedRepublish.status, 200);
  assert.match(JSON.stringify(blockedRepublish.value), /WORKPLACE_DELETION_PENDING/);

  const blockedSync = await ctx.rpc(
    user.session,
    'pull_workplace_changes',
    {
      p_workplace_id: restorableId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: restorableIncarnationId,
      p_after_seq: 0,
    },
    device.deviceId,
  );
  assert.notEqual(blockedSync.status, 200);
  assert.match(JSON.stringify(blockedSync.value), /WORKPLACE_DELETION_PENDING/);

  // API-17: restore_workplace with stale incarnation must fail.
  const staleRestore = await ctx.rpc(user.session, 'restore_workplace', {
    p_workplace_id: restorableId,
    p_origin_device_id: device.deviceId,
    p_expected_incarnation_id: ctx.randomUUID(),
  });
  assert.ok(staleRestore.status >= 400);
  assert.match(JSON.stringify(staleRestore.value), /WORKPLACE_INCARNATION_MISMATCH/);

  const restored = await ctx.rpc(
    user.session,
    'restore_workplace',
    {
      p_workplace_id: restorableId,
      p_origin_device_id: device.deviceId,
      p_expected_incarnation_id: restorableIncarnationId,
    },
    device.deviceId,
  );
  assert.equal(restored.status, 200, JSON.stringify(restored.value));
  assert.equal(restored.value.lifecycleStatus, 'active');
  assert.equal(restored.value.restored, true);

  const activeAgain = await ctx.rpc(
    user.session,
    'get_workplace_lifecycle_status',
    { p_workplace_id: restorableId, p_origin_device_id: device.deviceId },
    device.deviceId,
  );
  assert.equal(activeAgain.value.lifecycleStatus, 'active');

  // API-17, API-18 & LIFE-07: seed sync_events and conflict_receipts, test expiry boundary, batch limit, and 6-table cascade.
  const purgeId = ctx.randomUUID();
  const purgedPublish = await ctx.publish(user, device, {
    workplaceId: purgeId,
    records: [{ recordKey: 'account:purge', payload: { amount: 1 } }],
    auditEvents: [{ id: 'audit:purge', payload: { change: 'purged with workplace' } }],
  });
  // Seed workplace_sync_events and sync_internal.workplace_conflict_receipts on purgeId.
  const seedPush = await ctx.push(user, device, purgeId, purgedPublish.incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: Date.now(),
      writes: [{ recordKey: 'account:purge', baseRevision: 1, deleted: false, payload: { amount: 2 } }],
    },
  ]);
  assert.equal(seedPush.status, 200, JSON.stringify(seedPush.value));
  const seedConflict = await ctx.push(user, device, purgeId, purgedPublish.incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: Date.now(),
      writes: [{ recordKey: 'account:purge', baseRevision: 1, deleted: false, payload: { amount: 3 } }],
    },
  ]);
  assert.equal(seedConflict.status, 200, JSON.stringify(seedConflict.value));
  assert.equal(seedConflict.value.results[0].status, 'conflict');

  const purgeRequest = await request(purgeId, purgedPublish.incarnationId);
  assert.equal(purgeRequest.status, 200, JSON.stringify(purgeRequest.value));

  // Second expired workplace to test p_batch_limit and list_cloud_workplaces sort order.
  const secondPurgeId = ctx.randomUUID();
  const secondPublish = await ctx.publish(user, device, {
    workplaceId: secondPurgeId,
    records: [{ recordKey: `workplace:${secondPurgeId}`, payload: { name: 'Expired second' } }],
  });
  const secondDeleteReq = await request(secondPurgeId, secondPublish.incarnationId);
  assert.equal(secondDeleteReq.status, 200);

  // API-18: authenticated user must be denied purge_expired_workplaces.
  const userPurgeDenied = await ctx.rpc(user.session, 'purge_expired_workplaces', { p_batch_limit: 10 });
  assert.ok(userPurgeDenied.status >= 400, 'Authenticated users must not execute purge_expired_workplaces.');

  const now = Date.now();
  const { error: expireFirstErr } = await ctx.admin
    .from('workplaces')
    .update({
      deletion_requested_at_ms: now - 31 * 24 * 60 * 60 * 1000,
      deletion_expires_at_ms: now - 10_000,
    })
    .eq('id', purgeId);
  assert.ifError(expireFirstErr);

  const { error: expireSecondErr } = await ctx.admin
    .from('workplaces')
    .update({
      deletion_requested_at_ms: now - 31 * 24 * 60 * 60 * 1000,
      deletion_expires_at_ms: now - 1_000,
    })
    .eq('id', secondPurgeId);
  assert.ifError(expireSecondErr);

  // API-07: list_cloud_workplaces must order active before expired, and expired by deletionExpiresAt asc.
  const orderedList = await ctx.rpc(user.session, 'list_cloud_workplaces', {
    p_origin_device_id: device.deviceId,
  });
  assert.equal(orderedList.status, 200, JSON.stringify(orderedList.value));
  const idsInOrder = orderedList.value.workplaces.map(w => w.workplaceId);
  assert.ok(idsInOrder.indexOf(restorableId) < idsInOrder.indexOf(purgeId));
  assert.ok(idsInOrder.indexOf(purgeId) < idsInOrder.indexOf(secondPurgeId));
  const expiredEntry = orderedList.value.workplaces.find(w => w.workplaceId === purgeId);
  assert.equal(expiredEntry.lifecycleStatus, 'deletion_expired');
  assert.equal(expiredEntry.canRestore, false);

  // API-16 & API-17: expired workplace reports deletion_expired and rejects restore.
  const expiredStatus = await ctx.rpc(user.session, 'get_workplace_lifecycle_status', {
    p_workplace_id: purgeId,
    p_origin_device_id: device.deviceId,
  });
  assert.equal(expiredStatus.status, 200);
  assert.equal(expiredStatus.value.lifecycleStatus, 'deletion_expired');
  assert.equal(expiredStatus.value.canRestore, false);

  const expiredRestore = await ctx.rpc(user.session, 'restore_workplace', {
    p_workplace_id: purgeId,
    p_origin_device_id: device.deviceId,
    p_expected_incarnation_id: purgedPublish.incarnationId,
  });
  assert.ok(expiredRestore.status >= 400);
  assert.match(JSON.stringify(expiredRestore.value), /WORKPLACE_DELETION_EXPIRED/);

  // API-05: republishing an expired (not yet purged) workplace succeeds under a new incarnation.
  const republishExpiredId = ctx.randomUUID();
  const firstGen = await ctx.publish(user, device, {
    workplaceId: republishExpiredId,
    records: [{ recordKey: `workplace:${republishExpiredId}`, payload: { name: 'Gen 1' } }],
  });
  assert.equal((await request(republishExpiredId, firstGen.incarnationId)).status, 200);
  const { error: expireRepublishErr } = await ctx.admin
    .from('workplaces')
    .update({
      deletion_requested_at_ms: now - 31 * 24 * 60 * 60 * 1000,
      deletion_expires_at_ms: now - 500,
    })
    .eq('id', republishExpiredId);
  assert.ifError(expireRepublishErr);
  const secondGen = await ctx.publish(user, device, {
    workplaceId: republishExpiredId,
    records: [{ recordKey: `workplace:${republishExpiredId}`, payload: { name: 'Gen 2' } }],
  });
  assert.notEqual(secondGen.incarnationId, firstGen.incarnationId);
  assert.equal(secondGen.finalized.alreadyPublished, false);

  // API-18: p_batch_limit: 1 purges only the earliest-expiring expired workplace (purgeId).
  const batchPurged = await ctx.admin.rpc('purge_expired_workplaces', { p_batch_limit: 1 });
  assert.ifError(batchPurged.error);
  assert.equal(batchPurged.data.purgedCount, 1);
  assert.deepEqual(batchPurged.data.purgedWorkplaceIds, [purgeId]);

  // Clean up remaining expired workplace.
  const restPurged = await ctx.admin.rpc('purge_expired_workplaces', { p_batch_limit: 10 });
  assert.ifError(restPurged.error);
  assert.ok(restPurged.data.purgedWorkplaceIds.includes(secondPurgeId));

  const { data: deletedWorkplace, error: workplaceError } = await ctx.admin
    .from('workplaces')
    .select('id')
    .eq('id', purgeId)
    .maybeSingle();
  assert.ifError(workplaceError);
  assert.equal(deletedWorkplace, null);

  for (const tableName of [
    'workplace_records',
    'workplace_audit_events',
    'workplace_sync_events',
    'workplace_memberships',
    'workplace_sync_hints',
  ]) {
    const { data, error } = await ctx.admin
      .from(tableName)
      .select('*')
      .eq('workplace_id', purgeId);
    assert.ifError(error);
    assert.deepEqual(data, [], `Purged workplace must have zero rows in ${tableName}.`);
  }

  const gone = await ctx.rpc(
    user.session,
    'get_workplace_lifecycle_status',
    { p_workplace_id: purgeId, p_origin_device_id: device.deviceId },
    device.deviceId,
  );
  assert.equal(gone.status, 200);
  assert.equal(gone.value.lifecycleStatus, 'not_found');

  return { restorableId, purgeId };
}
