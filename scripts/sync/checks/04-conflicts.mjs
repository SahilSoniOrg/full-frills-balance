import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
export async function runConflictChecks(ctx, state) {
  const { rpc } = ctx;
  const { a, d1, d3, now, pubWpId, accBankId, accFoodId, jrnId, staleActId } = state;
  // 13. PR 6: Conflict resolution engine live server checks (new actionId Keep mine, stale Keep mine re-conflict,
  //     accepted_deletion journal reinstatement with audit event, budget tombstone monotonic reinstatement, and audit replay dedupe).

  // 13a. Reusing staleActId returns stored conflict receipt; Keep mine with NEW actionId at acceptedRevision (1) succeeds -> rev 2.
  const reuseConflictedId = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: staleActId,
          clientEditedAt: now + 500,
          baseRevisions: {
            [`journal:${jrnId}`]: 1,
          },
          dependencies: [],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnId,
                workplaceId: pubWpId,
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
    d3.deviceId,
  );
  assert.equal(reuseConflictedId.status, 200);
  assert.equal(reuseConflictedId.value.results[0].status, 'conflict');
  const keepMineAct1 = randomUUID();
  const keepMinePush1 = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: keepMineAct1,
          clientEditedAt: now + 510,
          baseRevisions: {
            [`journal:${jrnId}`]: 1,
          },
          dependencies: [],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnId,
                workplaceId: pubWpId,
                journalDate: now - 3000,
                description: 'Keep Mine Coffee Rev 2',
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
                updatedAt: now + 510,
                deletedAt: null,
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
    d3.deviceId,
  );
  assert.equal(keepMinePush1.status, 200);
  assert.equal(keepMinePush1.value.results[0].status, 'applied');
  assert.equal(keepMinePush1.value.results[0].newRevisions[`journal:${jrnId}`], 2);

  // 13b. Delete/update: Device 1 deletes jrnId (rev 3), Device 3 sends stale edit -> accepted_deletion conflict ->
  //      Keep mine reinstates jrnId with balanced lines + reinstatement audit event (rev 4).
  const delJrnPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 520,
          baseRevisions: {
            [`journal:${jrnId}`]: 2,
          },
          dependencies: [],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnId,
                workplaceId: pubWpId,
                journalDate: now - 3000,
                description: 'Keep Mine Coffee Rev 2',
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
                updatedAt: now + 520,
                deletedAt: now + 520,
              },
            ],
            transactions: [],
            openItems: [],
            settlementAllocations: [],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(delJrnPush.status, 200);
  assert.equal(delJrnPush.value.results[0].status, 'applied');
  assert.equal(delJrnPush.value.results[0].newRevisions[`journal:${jrnId}`], 3);
  const staleAfterDel = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 525,
          baseRevisions: {
            [`journal:${jrnId}`]: 2,
          },
          dependencies: [],
          auditEvents: [],
          entities: {
            journals: [
              {
                id: jrnId,
                workplaceId: pubWpId,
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
    d3.deviceId,
  );
  assert.equal(staleAfterDel.status, 200);
  assert.equal(staleAfterDel.value.results[0].status, 'conflict');
  assert.equal(staleAfterDel.value.results[0].conflict.conflictReason, 'accepted_deletion');
  assert.equal(staleAfterDel.value.results[0].conflict.acceptedRevision, 3);
  const acceptedJournalState = staleAfterDel.value.results[0].conflict.acceptedState;
  assert.deepEqual(Object.keys(acceptedJournalState).sort(), ['entities', 'tombstones']);
  assert.equal(acceptedJournalState.entities.journals[0].id, jrnId);
  assert.notEqual(acceptedJournalState.entities.journals[0].deletedAt, null);
  const reinstateAuditId = `aud-reinstate-${randomUUID()}`;
  const reinstatePush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 530,
          baseRevisions: {
            [`journal:${jrnId}`]: 3,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [
            {
              id: reinstateAuditId,
              workplaceId: pubWpId,
              entityType: 'journal',
              entityId: jrnId,
              action: 'UPDATE',
              changes: JSON.stringify({
                schemaVersion: 2,
                action: 'UPDATE',
                eventType: 'journal.reinstated',
              }),
              timestamp: now + 530,
              createdAt: now + 530,
              source: 'sync',
              eventType: 'journal.reinstated',
              correlationId: staleAfterDel.value.results[0].conflict.conflictId,
            },
          ],
          entities: {
            journals: [
              {
                id: jrnId,
                workplaceId: pubWpId,
                journalDate: now - 3000,
                description: 'Reinstated Coffee',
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
                updatedAt: now + 530,
                deletedAt: null,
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
    d3.deviceId,
  );
  assert.equal(reinstatePush.status, 200);
  assert.equal(reinstatePush.value.results[0].status, 'applied');
  assert.equal(reinstatePush.value.results[0].newRevisions[`journal:${jrnId}`], 4);

  // 13c. Replaying the same audit event ID under a new audit.append action deduplicates without error or conflict
  const replayAuditPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 535,
          baseRevisions: {},
          dependencies: [],
          auditEvents: [
            {
              id: reinstateAuditId,
              workplaceId: pubWpId,
              entityType: 'journal',
              entityId: jrnId,
              action: 'UPDATE',
              changes: JSON.stringify({
                schemaVersion: 2,
                action: 'UPDATE',
                eventType: 'journal.reinstated',
              }),
              timestamp: now + 530,
              createdAt: now + 530,
              source: 'sync',
              eventType: 'journal.reinstated',
              correlationId: null,
            },
          ],
          entities: {},
        },
      ],
    },
    d3.deviceId,
  );
  assert.equal(replayAuditPush.status, 200);
  assert.equal(replayAuditPush.value.results[0].status, 'applied');

  // 13d. Hard-deleted budget tombstone reinstated via Keep mine advances revision monotonically (1 -> 2 -> 3)
  const bdgId = `bdg-${randomUUID()}`;
  const bdgLifecycle = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 540,
          baseRevisions: {
            [`budget:${bdgId}`]: null,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [],
          entities: {
            budgets: [
              {
                id: bdgId,
                workplaceId: pubWpId,
                name: 'Dining',
                amount: 3000,
                currencyCode: 'INR',
                startMonth: '2026-12',
                intervalType: 'MONTHLY',
                intervalN: 1,
                startDate: null,
                recurrenceDay: null,
                recurrenceMonth: null,
                active: true,
                assetAccountIds: [accBankId],
                createdAt: now + 540,
                updatedAt: now + 540,
              },
            ],
            budgetScopes: [
              {
                id: `bs-${randomUUID()}`,
                workplaceId: pubWpId,
                budgetId: bdgId,
                accountId: accFoodId,
                createdAt: now + 540,
                updatedAt: now + 540,
              },
            ],
            replaceBudgetScopeBudgetIds: [bdgId],
          },
        },
        {
          actionId: randomUUID(),
          clientEditedAt: now + 545,
          baseRevisions: {
            [`budget:${bdgId}`]: 1,
          },
          dependencies: [],
          auditEvents: [],
          tombstones: [
            {
              entityType: 'budget',
              entityId: bdgId,
              workplaceId: pubWpId,
              deletedAt: now + 545,
            },
          ],
        },
        {
          actionId: randomUUID(),
          clientEditedAt: now + 550,
          baseRevisions: {
            [`budget:${bdgId}`]: 2,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [],
          entities: {
            budgets: [
              {
                id: bdgId,
                workplaceId: pubWpId,
                name: 'Dining Reinstated',
                amount: 3500,
                currencyCode: 'INR',
                startMonth: '2026-12',
                intervalType: 'MONTHLY',
                intervalN: 1,
                startDate: null,
                recurrenceDay: null,
                recurrenceMonth: null,
                active: true,
                assetAccountIds: [accBankId],
                createdAt: now + 540,
                updatedAt: now + 550,
              },
            ],
            budgetScopes: [],
            replaceBudgetScopeBudgetIds: [bdgId],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(bdgLifecycle.status, 200);
  assert.equal(bdgLifecycle.value.results[0].newRevisions[`budget:${bdgId}`], 1);
  assert.equal(bdgLifecycle.value.results[1].newRevisions[`budget:${bdgId}`], 2);
  assert.equal(bdgLifecycle.value.results[2].status, 'applied');
  assert.equal(bdgLifecycle.value.results[2].newRevisions[`budget:${bdgId}`], 3);
  console.log(
    'PR 6 live conflict resolution, accepted_deletion journal reinstatement, tombstone monotonic revision, and audit dedupe checks passed.',
  );
  return state;
}
