import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function runCloudDeletionChecks(ctx, state) {
  const { clientSchemaVersion, admin, rpc, table } = ctx;
  const { a, b, d1, d2, d3, db, now, listArgs, pubWpId } = state;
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

  return state;
}
