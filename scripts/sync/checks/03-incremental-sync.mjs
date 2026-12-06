import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
export async function runIncrementalSyncChecks(ctx, state) {
  const { rpc, enroll } = ctx;
  const { a, b, d1, d2, db, now, pubWpId, accBankId, accFoodId, jrnId } = state;
  // 12. PR 5: Incremental push/pull, idempotent lost-response retry, concurrent conflict + independent progress,
  //     tombstones, and access/validation rejection.
  const d3 = await enroll(a, randomUUID());
  const jrnDev1 = `jrn-d1-${randomUUID()}`;
  const jrnDev3 = `jrn-d3-${randomUUID()}`;
  const actDev1 = randomUUID();
  const actDev3 = randomUUID();
  const auditDev1 = `aud-d1-${randomUUID()}`;

  // 12a. Two enrolled Devices exchange distinct offline edits
  const pushD1 = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: actDev1,
          clientEditedAt: now + 100,
          baseRevisions: {
            [`journal:${jrnDev1}`]: null,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [
            {
              id: auditDev1,
              workplaceId: pubWpId,
              entityType: 'journal',
              entityId: jrnDev1,
              action: 'CREATE',
              changes: JSON.stringify({
                schemaVersion: 2,
                action: 'CREATE',
              }),
              timestamp: now + 100,
              createdAt: now + 100,
              source: 'app',
              eventType: 'journal.created',
              correlationId: null,
            },
          ],
          entities: {
            journals: [
              {
                id: jrnDev1,
                workplaceId: pubWpId,
                journalDate: now + 100,
                description: 'Device 1 Tea',
                notes: null,
                currencyCode: 'INR',
                status: 'POSTED',
                originalJournalId: null,
                reversingJournalId: null,
                plannedPaymentId: null,
                totalAmount: 120,
                transactionCount: 2,
                displayType: 'EXPENSE',
                createdAt: now + 100,
                updatedAt: now + 100,
                deletedAt: null,
              },
            ],
            transactions: [
              {
                id: `tx-d1-1-${randomUUID()}`,
                workplaceId: pubWpId,
                journalId: jrnDev1,
                accountId: accFoodId,
                amount: 120,
                transactionType: 'DEBIT',
                currencyCode: 'INR',
                transactionDate: now + 100,
                notes: null,
                exchangeRate: null,
                createdAt: now + 100,
                updatedAt: now + 100,
                deletedAt: null,
              },
              {
                id: `tx-d1-2-${randomUUID()}`,
                workplaceId: pubWpId,
                journalId: jrnDev1,
                accountId: accBankId,
                amount: 120,
                transactionType: 'CREDIT',
                currencyCode: 'INR',
                transactionDate: now + 100,
                notes: null,
                exchangeRate: null,
                createdAt: now + 100,
                updatedAt: now + 100,
                deletedAt: null,
              },
            ],
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(pushD1.status, 200);
  assert.equal(pushD1.value.results[0].status, 'applied');
  assert.equal(pushD1.value.results[0].serverSeq, 2);

  // 12b. Retry after lost response returns duplicate_idempotent with same serverSeq and no duplicate event
  const pushD1Retry = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: actDev1,
          clientEditedAt: now + 100,
          baseRevisions: {
            [`journal:${jrnDev1}`]: null,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnDev1,
              },
            ],
            transactions: [],
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(pushD1Retry.status, 200);
  assert.equal(pushD1Retry.value.results[0].status, 'duplicate_idempotent');
  assert.equal(pushD1Retry.value.results[0].serverSeq, 2);

  // 12c. Stale concurrent edit conflicts while an independent action in the SAME push still applies
  const staleActId = randomUUID();
  const mixedPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: staleActId,
          clientEditedAt: now + 200,
          baseRevisions: {
            [`journal:${jrnId}`]: 99,
          },
          dependencies: [],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnId,
                workplaceId: pubWpId,
                journalDate: now,
                description: 'Stale Coffee Edit',
                notes: null,
                currencyCode: 'INR',
                status: 'POSTED',
                originalJournalId: null,
                reversingJournalId: null,
                plannedPaymentId: null,
                totalAmount: 250,
                transactionCount: 2,
                displayType: 'EXPENSE',
                createdAt: now,
                updatedAt: now + 200,
                deletedAt: null,
              },
            ],
            transactions: [],
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
        },
        {
          actionId: actDev3,
          clientEditedAt: now + 200,
          baseRevisions: {
            [`journal:${jrnDev3}`]: null,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnDev3,
                workplaceId: pubWpId,
                journalDate: now + 200,
                description: 'Device 3 Snacks',
                notes: null,
                currencyCode: 'INR',
                status: 'POSTED',
                originalJournalId: null,
                reversingJournalId: null,
                plannedPaymentId: null,
                totalAmount: 180,
                transactionCount: 2,
                displayType: 'EXPENSE',
                createdAt: now + 200,
                updatedAt: now + 200,
                deletedAt: null,
              },
            ],
            transactions: [
              {
                id: `tx-d3-1-${randomUUID()}`,
                workplaceId: pubWpId,
                journalId: jrnDev3,
                accountId: accFoodId,
                amount: 180,
                transactionType: 'DEBIT',
                currencyCode: 'INR',
                transactionDate: now + 200,
                notes: null,
                exchangeRate: null,
                createdAt: now + 200,
                updatedAt: now + 200,
                deletedAt: null,
              },
              {
                id: `tx-d3-2-${randomUUID()}`,
                workplaceId: pubWpId,
                journalId: jrnDev3,
                accountId: accBankId,
                amount: 180,
                transactionType: 'CREDIT',
                currencyCode: 'INR',
                transactionDate: now + 200,
                notes: null,
                exchangeRate: null,
                createdAt: now + 200,
                updatedAt: now + 200,
                deletedAt: null,
              },
            ],
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
        },
      ],
    },
    d3.deviceId,
  );
  assert.equal(mixedPush.status, 200);
  assert.equal(mixedPush.value.results[0].status, 'conflict');
  assert.equal(mixedPush.value.results[0].conflict.conflictReason, 'revision_mismatch');
  assert.equal(mixedPush.value.results[1].status, 'applied');
  assert.equal(mixedPush.value.results[1].serverSeq, 3);

  // 12d. Pull recovery from old checkpoint (afterSeq = 1) returns both events in strict serverSeq order
  const pullRes = await rpc(
    a.session,
    'pull_workplace_changes',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_after_seq: 1,
      p_limit: 50,
    },
    d1.deviceId,
  );
  assert.equal(pullRes.status, 200);
  assert.deepEqual(
    pullRes.value.entries.map(e => e.serverSeq),
    [2, 3],
  );
  assert.equal(pullRes.value.nextSeq, 3);
  assert.equal(pullRes.value.hasMore, false);

  // 12e. Wrong User, wrong Device, missing dependency, and invalid payload are rejected safely.
  const wrongUserPush = await rpc(
    b.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: db.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: [],
          auditEvents: [],
          entities: {},
        },
      ],
    },
    db.deviceId,
  );
  assert.equal(wrongUserPush.status, 403);
  const wrongDevicePull = await rpc(
    a.session,
    'pull_workplace_changes',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d2.deviceId,
      p_after_seq: 0,
      p_limit: 10,
    },
    d2.deviceId,
  );
  assert.equal(wrongDevicePull.status, 403);
  const missingDepAndInvalid = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: ['account:does-not-exist'],
          auditEvents: [],
          entities: {},
        },
        {
          actionId: randomUUID(),
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: [],
          auditEvents: [],
          entities: {
            inboxRecords: [
              {
                id: 'inb-bad',
                workplaceId: pubWpId,
                channel: 'email',
              },
            ],
          },
        },
        {
          actionId: randomUUID(),
          clientEditedAt: now + 1,
          baseRevisions: { 'journal:jrn-bad-reference': null },
          dependencies: [],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: 'jrn-bad-reference',
                workplaceId: pubWpId,
                journalDate: now + 1,
                description: 'Dangling reference must roll back',
                notes: null,
                currencyCode: 'INR',
                status: 'PLANNED',
                originalJournalId: null,
                reversingJournalId: null,
                plannedPaymentId: null,
                totalAmount: 1,
                transactionCount: 1,
                displayType: 'EXPENSE',
                createdAt: now + 1,
                updatedAt: now + 1,
                deletedAt: null,
              },
            ],
            transactions: [
              {
                id: `tx-bad-reference-${randomUUID()}`,
                workplaceId: pubWpId,
                journalId: 'jrn-bad-reference',
                accountId: 'missing-account',
                amount: 1,
                transactionType: 'DEBIT',
                currencyCode: 'INR',
                transactionDate: now + 1,
                notes: null,
                exchangeRate: null,
                createdAt: now + 1,
                updatedAt: now + 1,
                deletedAt: null,
              },
            ],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(missingDepAndInvalid.status, 200);
  assert.equal(missingDepAndInvalid.value.results[0].status, 'rejected_dependency');
  assert.equal(missingDepAndInvalid.value.results[1].status, 'rejected_validation');
  assert.equal(missingDepAndInvalid.value.results[2].status, 'rejected_validation');
  assert.match(missingDepAndInvalid.value.results[2].errorMessage, /broken transaction reference/);

  // Child-only write (journalMetadata without journal row) must bump parent journal revision and trigger conflicts.
  const childOnlyD1 = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 250,
          baseRevisions: { [`journal:${jrnDev1}`]: 1 },
          dependencies: [],
          auditEvents: [],
          entities: {
            journalMetadata: [
              {
                id: `jm-${jrnDev1}`,
                workplaceId: pubWpId,
                journalId: jrnDev1,
                importSource: null,
                originalSmsId: null,
                metadataJson: JSON.stringify({ note: 'child-only' }),
                referenceNumber: 'REF-1',
                captureReviewState: null,
                hasHistoricalSmsEvidence: null,
                createdAt: now + 250,
                updatedAt: now + 250,
              },
            ],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(childOnlyD1.status, 200);
  assert.equal(childOnlyD1.value.results[0].status, 'applied');
  assert.equal(childOnlyD1.value.results[0].newRevisions[`journal:${jrnDev1}`], 2);

  const staleChildOnlyD3 = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 251,
          baseRevisions: { [`journal:${jrnDev1}`]: 1 },
          dependencies: [],
          auditEvents: [],
          entities: {
            journalMetadata: [
              {
                id: `jm-${jrnDev1}`,
                workplaceId: pubWpId,
                journalId: jrnDev1,
                importSource: null,
                originalSmsId: null,
                metadataJson: JSON.stringify({ note: 'stale-child-only' }),
                referenceNumber: 'REF-2',
                captureReviewState: null,
                hasHistoricalSmsEvidence: null,
                createdAt: now + 251,
                updatedAt: now + 251,
              },
            ],
          },
        },
      ],
    },
    d3.deviceId,
  );
  assert.equal(staleChildOnlyD3.status, 200);
  assert.equal(staleChildOnlyD3.value.results[0].status, 'conflict');
  assert.equal(staleChildOnlyD3.value.results[0].conflict.acceptedRevision, 2);

  console.log(
    'PR 5 live incremental push/pull, idempotency, conflicts, and access/validation denial checks passed.',
  );
  return {
    ...state,
    d3,
    staleActId,
  };
}
