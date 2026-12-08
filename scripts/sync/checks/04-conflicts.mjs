import assert from 'node:assert/strict';

export async function runConflictChecks(ctx) {
  const user = await ctx.signUp();
  const firstDevice = await ctx.enroll(user);
  const secondDevice = await ctx.enroll(user);
  const workplaceId = ctx.randomUUID();

  const published = await ctx.publish(user, firstDevice, {
    workplaceId,
    records: [
      { recordKey: `workplace:${workplaceId}`, payload: { name: 'Conflict checks' } },
      { recordKey: 'account:cash', payload: { amount: 10, label: 'opening balance' } },
    ],
  });
  const incarnationId = published.incarnationId;

  const acceptedAction = {
    actionId: ctx.randomUUID(),
    clientEditedAt: 20_000,
    writes: [
      {
        recordKey: 'account:cash',
        baseRevision: 1,
        deleted: false,
        payload: { amount: 12, label: 'first device' },
      },
    ],
  };
  const accepted = await ctx.push(user, firstDevice, workplaceId, incarnationId, [acceptedAction]);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.value));
  assert.equal(accepted.value.results[0].status, 'applied');
  assert.equal(accepted.value.results[0].serverSeq, 2);

  const concurrentAction = {
    actionId: ctx.randomUUID(),
    clientEditedAt: 20_001,
    writes: [
      {
        recordKey: 'account:cash',
        baseRevision: 1,
        deleted: false,
        payload: { amount: 90, label: 'second device proposal' },
      },
      {
        recordKey: 'account:unrelated',
        baseRevision: null,
        deleted: false,
        payload: { amount: 40 },
      },
    ],
  };
  const conflict = await ctx.push(user, secondDevice, workplaceId, incarnationId, [concurrentAction]);
  assert.equal(conflict.status, 200, JSON.stringify(conflict.value));
  assert.equal(conflict.value.results[0].status, 'conflict');

  // API-11: rejected conflict must not advance current_checkpoint.
  const { data: wpAfterConflict, error: wpAfterConflictErr } = await ctx.admin
    .from('workplaces')
    .select('current_checkpoint')
    .eq('id', workplaceId)
    .single();
  assert.ifError(wpAfterConflictErr);
  assert.equal(wpAfterConflict.current_checkpoint, 2);

  const details = conflict.value.results[0].conflicts[0];
  assert.equal('conflict' in conflict.value.results[0], false);
  assert.equal(details.recordKey, 'account:cash');
  assert.equal(details.conflictReason, 'revision_mismatch');
  assert.equal(details.proposedBaseRevision, 1);
  assert.equal(details.acceptedRevision, 2);
  assert.equal(details.acceptedSeq, 2);
  assert.equal(details.acceptedByDeviceId, firstDevice.deviceId);
  assert.equal(details.observedAtSeq, 2);
  assert.equal(details.acceptedDeleted, false);
  assert.deepEqual(details.acceptedPayload, { amount: 12, label: 'first device' });
  assert.equal(typeof details.acceptedAt, 'number');
  assert.equal(conflict.value.results[0].conflicts.length, 1);

  const retry = await ctx.push(user, secondDevice, workplaceId, incarnationId, [concurrentAction]);
  assert.equal(retry.status, 200, JSON.stringify(retry.value));
  assert.equal(retry.value.results[0].status, 'duplicate_idempotent');
  assert.equal(retry.value.results[0].conflicts[0].acceptedRevision, 2);

  const { data: missingRecord, error: missingRecordError } = await ctx.admin
    .from('workplace_records')
    .select('record_key')
    .eq('workplace_id', workplaceId)
    .eq('record_key', 'account:unrelated')
    .maybeSingle();
  assert.ifError(missingRecordError);
  assert.equal(missingRecord, null, 'A conflicted multi-record action must apply no writes.');

  // CON-03 / API-11: mixed-outcome batch — conflict on action #1 does not block independent action #2.
  const mixedBatch = await ctx.push(user, secondDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_001,
      writes: [
        {
          recordKey: 'account:cash',
          baseRevision: 1,
          deleted: false,
          payload: { amount: 77 },
        },
      ],
    },
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_001,
      writes: [
        {
          recordKey: 'account:independent',
          baseRevision: null,
          deleted: false,
          payload: { amount: 55 },
        },
      ],
    },
  ]);
  assert.equal(mixedBatch.status, 200, JSON.stringify(mixedBatch.value));
  assert.equal(mixedBatch.value.results[0].status, 'conflict');
  assert.equal(mixedBatch.value.results[1].status, 'applied');
  assert.equal(mixedBatch.value.results[1].serverSeq, 3);

  const deleteAction = {
    actionId: ctx.randomUUID(),
    clientEditedAt: 20_002,
    writes: [
      {
        recordKey: 'account:cash',
        baseRevision: 2,
        deleted: true,
        payload: { lastKnownSummary: 'Cash account removed' },
      },
    ],
  };
  const deleted = await ctx.push(user, firstDevice, workplaceId, incarnationId, [deleteAction]);
  assert.equal(deleted.status, 200, JSON.stringify(deleted.value));
  assert.equal(deleted.value.results[0].status, 'applied');
  assert.equal(deleted.value.results[0].newRevisions['account:cash'], 3);

  const staleAfterDelete = await ctx.push(user, secondDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_003,
      writes: [
        {
          recordKey: 'account:cash',
          baseRevision: 2,
          deleted: false,
          payload: { amount: 99 },
        },
      ],
    },
  ]);
  assert.equal(staleAfterDelete.status, 200, JSON.stringify(staleAfterDelete.value));
  const deletionConflict = staleAfterDelete.value.results[0].conflicts[0];
  assert.equal(deletionConflict.conflictReason, 'accepted_deletion');
  assert.equal(deletionConflict.acceptedDeleted, true);
  assert.equal(deletionConflict.acceptedRevision, 3);
  assert.deepEqual(deletionConflict.acceptedPayload, {
    lastKnownSummary: 'Cash account removed',
  });

  // API-12: deleted dependency must also be rejected as rejected_dependency.
  const deletedDependency = await ctx.push(user, secondDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_004,
      dependencies: ['account:cash'],
      writes: [
        {
          recordKey: 'journal:depends-on-deleted',
          baseRevision: null,
          deleted: false,
          payload: { entries: [] },
        },
      ],
    },
  ]);
  assert.equal(deletedDependency.status, 200, JSON.stringify(deletedDependency.value));
  assert.equal(deletedDependency.value.results[0].status, 'rejected_dependency');
  assert.equal(deletedDependency.value.results[0].missingDependency, 'account:cash');

  // API-12: missing dependency rejected, then succeeds after dependency is created.
  const missingDependency = await ctx.push(user, secondDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_004,
      dependencies: ['account:not-yet-created'],
      writes: [
        {
          recordKey: 'journal:dependent',
          baseRevision: null,
          deleted: false,
          payload: { entries: [] },
        },
      ],
    },
  ]);
  assert.equal(missingDependency.status, 200, JSON.stringify(missingDependency.value));
  assert.deepEqual(missingDependency.value.results[0], {
    actionId: missingDependency.value.results[0].actionId,
    status: 'rejected_dependency',
    missingDependency: 'account:not-yet-created',
    errorCode: 'MISSING_DEPENDENCY',
    errorMessage: 'Missing dependency: account:not-yet-created',
  });

  const createDep = await ctx.push(user, firstDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_005,
      writes: [
        {
          recordKey: 'account:not-yet-created',
          baseRevision: null,
          deleted: false,
          payload: { amount: 0 },
        },
      ],
    },
  ]);
  assert.equal(createDep.status, 200, JSON.stringify(createDep.value));
  assert.equal(createDep.value.results[0].status, 'applied');

  const retryAfterDepExists = await ctx.push(user, secondDevice, workplaceId, incarnationId, [
    {
      actionId: ctx.randomUUID(),
      clientEditedAt: 20_006,
      dependencies: ['account:not-yet-created'],
      writes: [
        {
          recordKey: 'journal:dependent',
          baseRevision: null,
          deleted: false,
          payload: { entries: [] },
        },
      ],
    },
  ]);
  assert.equal(retryAfterDepExists.status, 200, JSON.stringify(retryAfterDepExists.value));
  assert.equal(retryAfterDepExists.value.results[0].status, 'applied');
  assert.equal(retryAfterDepExists.value.results[0].newRevisions['journal:dependent'], 1);

  return { workplaceId, incarnationId, firstDevice, secondDevice };
}
