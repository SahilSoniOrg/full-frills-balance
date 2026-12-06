import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function runIncrementalSyncChecks(ctx, state) {
  const { rpc, enroll } = ctx;
  const { a, b, d1, d2, db, now, pubWpId, accBankId, accFoodId, jrnId } = state;
  // 12. PR 5: Incremental push/pull, idempotent lost-response retry, concurrent conflict + independent progress,
  //     tombstones, and access/validation/version rejection.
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
      p_contract_version: 'workplace-sync.v1',
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: actDev1,
          kind: 'journal.upsert',
          clientEditedAt: now + 100,
          baseRevisions: { [`journal:${jrnDev1}`]: null },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          payload: {
            journal: {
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
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
          auditEvents: [
            {
              id: auditDev1,
              workplaceId: pubWpId,
              entityType: 'journal',
              entityId: jrnDev1,
              action: 'CREATE',
              changes: JSON.stringify({ schemaVersion: 2, action: 'CREATE' }),
              timestamp: now + 100,
              createdAt: now + 100,
              source: 'app',
              eventType: 'journal.created',
              correlationId: null,
            },
          ],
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
      p_contract_version: 'workplace-sync.v1',
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: actDev1,
          kind: 'journal.upsert',
          clientEditedAt: now + 100,
          baseRevisions: { [`journal:${jrnDev1}`]: null },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          payload: {
            journal: { id: jrnDev1 },
            transactions: [],
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
          auditEvents: [],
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
      p_contract_version: 'workplace-sync.v1',
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: staleActId,
          kind: 'journal.upsert',
          clientEditedAt: now + 200,
          baseRevisions: { [`journal:${jrnId}`]: 99 },
          dependencies: [],
          payload: {
            journal: {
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
            transactions: [],
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
          auditEvents: [],
        },
        {
          actionId: actDev3,
          kind: 'journal.upsert',
          clientEditedAt: now + 200,
          baseRevisions: { [`journal:${jrnDev3}`]: null },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          payload: {
            journal: {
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
            journalMetadata: null,
            openItems: [],
            settlementAllocations: [],
            inboxRecords: [],
          },
          auditEvents: [],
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
      p_contract_version: 'workplace-sync.v1',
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

  // 12e. Wrong User, wrong Device, missing dependency, invalid payload, and unsupported contract version rejected safely
  const wrongUserPush = await rpc(
    b.session,
    'push_workplace_actions',
    {
      p_contract_version: 'workplace-sync.v1',
      p_workplace_id: pubWpId,
      p_origin_device_id: db.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          kind: 'audit.append',
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: [],
          payload: {},
          auditEvents: [],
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
      p_contract_version: 'workplace-sync.v1',
      p_workplace_id: pubWpId,
      p_origin_device_id: d2.deviceId,
      p_after_seq: 0,
      p_limit: 10,
    },
    d2.deviceId,
  );
  assert.equal(wrongDevicePull.status, 403);

  const unsupportedPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_contract_version: 'workplace-sync.v999',
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          kind: 'audit.append',
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: [],
          payload: {},
          auditEvents: [],
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(unsupportedPush.status, 400);
  assert.equal(unsupportedPush.value.message, 'CONTRACT_VERSION_UNSUPPORTED');

  const missingDepAndInvalid = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_contract_version: 'workplace-sync.v1',
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          kind: 'audit.append',
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: ['account:does-not-exist'],
          payload: {},
          auditEvents: [],
        },
        {
          actionId: randomUUID(),
          kind: 'inbox_record.upsert',
          clientEditedAt: now,
          baseRevisions: {},
          dependencies: [],
          payload: {
            inboxRecord: {
              id: 'inb-bad',
              workplaceId: pubWpId,
              channel: 'email',
            },
          },
          auditEvents: [],
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(missingDepAndInvalid.status, 200);
  assert.equal(missingDepAndInvalid.value.results[0].status, 'rejected_dependency');
  assert.equal(missingDepAndInvalid.value.results[1].status, 'rejected_validation');

  console.log(
    'PR 5 live incremental push/pull, idempotency, conflicts, and access/validation denial checks passed.',
  );

  return { ...state, d3, staleActId };
}
