import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function runSnapshotChecks(ctx, state) {
  const { rpc } = ctx;
  const { a, b, d1, d2, db, now, listArgs } = state;
  // 11. PR 4: Staged publish, incomplete upload invisibility, idempotent retry, duplicate rejection, excluded payload rejection, and download
  const pubWpId = randomUUID();
  const pubIdempotencyKey = `pub-${randomUUID()}`;
  let attemptId = randomUUID();
  const accBankId = `acc-bank-${randomUUID()}`;
  const accFoodId = `acc-food-${randomUUID()}`;
  const jrnId = `jrn-${randomUUID()}`;
  const personId = `per-${randomUUID()}`;
  const auditId = `aud-${randomUUID()}`;

  const beginArgs = {
    p_origin_device_id: d1.deviceId,
    p_idempotency_key: pubIdempotencyKey,
    p_attempt_id: attemptId,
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
  const beginRes = await rpc(a.session, 'begin_workplace_publish', beginArgs, d1.deviceId);
  assert.equal(beginRes.status, 200);
  assert.equal(beginRes.value.status, 'staging');
  assert.deepEqual(Object.keys(beginRes.value).sort(), [
    'attemptId',
    'sessionId',
    'status',
    'workplaceId',
  ]);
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
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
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
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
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
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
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

  // A restarted client attempt clears the previous attempt's staged chunks.
  const firstOldAttemptChunk = await rpc(
    a.session,
    'upload_workplace_publish_chunk',
    {
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
      p_chunk_index: 0,
      p_entity_type: validChunks[0][0],
      p_records: validChunks[0][1],
    },
    d1.deviceId,
  );
  assert.equal(firstOldAttemptChunk.status, 200);
  const staleAttemptId = attemptId;
  attemptId = randomUUID();
  const restarted = await rpc(
    a.session,
    'begin_workplace_publish',
    { ...beginArgs, p_attempt_id: attemptId },
    d1.deviceId,
  );
  assert.equal(restarted.status, 200);
  assert.equal(restarted.value.status, 'staging');
  assert.equal(restarted.value.attemptId, attemptId);
  const staleChunk = await rpc(
    a.session,
    'upload_workplace_publish_chunk',
    {
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: staleAttemptId,
      p_chunk_index: 1,
      p_entity_type: validChunks[0][0],
      p_records: validChunks[0][1],
    },
    d1.deviceId,
  );
  assert.equal(staleChunk.status, 400);
  assert.equal(staleChunk.value.message, 'PUBLISH_ATTEMPT_MISMATCH');
  const staleFinalize = await rpc(
    a.session,
    'finalize_workplace_publish',
    {
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: staleAttemptId,
    },
    d1.deviceId,
  );
  assert.equal(staleFinalize.status, 400);
  assert.equal(staleFinalize.value.message, 'PUBLISH_ATTEMPT_MISMATCH');
  const incompleteRestart = await rpc(
    a.session,
    'finalize_workplace_publish',
    {
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
    },
    d1.deviceId,
  );
  assert.equal(incompleteRestart.status, 400);
  assert.equal(incompleteRestart.value.message, 'INCOMPLETE_PUBLISH_SNAPSHOT');

  for (let i = 0; i < validChunks.length; i++) {
    const [entityType, records] = validChunks[i];
    const chunkRes = await rpc(
      a.session,
      'upload_workplace_publish_chunk',
      {
        p_origin_device_id: d1.deviceId,
        p_session_id: sessionId,
        p_attempt_id: attemptId,
        p_chunk_index: i,
        p_entity_type: entityType,
        p_records: records,
      },
      d1.deviceId,
    );
    assert.equal(chunkRes.status, 200);
    if (i === 0) {
      assert.deepEqual(Object.keys(chunkRes.value).sort(), [
        'attemptId',
        'chunkIndex',
        'recordCount',
        'sessionId',
      ]);
    }
  }

  // Finalize creates ownership + checkpoint 1
  const finalRes = await rpc(
    a.session,
    'finalize_workplace_publish',
    {
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
    },
    d1.deviceId,
  );
  assert.equal(finalRes.status, 200);
  assert.deepEqual(Object.keys(finalRes.value).sort(), [
    'acceptedAuditIds',
    'attemptId',
    'checkpoint',
    'ownerUserId',
    'publishedByDeviceId',
    'revisions',
    'serverAcceptedAt',
    'workplaceId',
  ]);
  assert.equal(finalRes.value.workplaceId, pubWpId);
  assert.equal(finalRes.value.checkpoint, 1);

  // Idempotent retry returns original result verbatim
  const retryFinal = await rpc(
    a.session,
    'finalize_workplace_publish',
    {
      p_origin_device_id: d1.deviceId,
      p_session_id: sessionId,
      p_attempt_id: attemptId,
    },
    d1.deviceId,
  );
  assert.equal(retryFinal.status, 200);
  assert.deepEqual(retryFinal.value, finalRes.value);
  const completedBegin = await rpc(
    a.session,
    'begin_workplace_publish',
    { ...beginArgs, p_attempt_id: attemptId },
    d1.deviceId,
  );
  assert.equal(completedBegin.status, 200);
  assert.equal(completedBegin.value.status, 'completed');
  assert.deepEqual(Object.keys(completedBegin.value).sort(), [
    'result',
    'sessionId',
    'status',
    'workplaceId',
  ]);
  assert.deepEqual(completedBegin.value.result, finalRes.value);

  // Duplicate publish under a new idempotency key is rejected (never merges or overwrites)
  const dupPublish = await rpc(
    a.session,
    'begin_workplace_publish',
    {
      p_origin_device_id: d1.deviceId,
      p_idempotency_key: `pub-${randomUUID()}`,
      p_attempt_id: randomUUID(),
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
      p_workplace_id: pubWpId,
      p_origin_device_id: d2.deviceId,
    },
    d2.deviceId,
  );
  assert.equal(revokedDownload.status, 403);

  console.log(
    'PR 4 live publish/download, idempotency, staging invisibility, and access-control checks passed.',
  );

  return { ...state, pubWpId, accBankId, accFoodId, jrnId, personId, auditId };
}
