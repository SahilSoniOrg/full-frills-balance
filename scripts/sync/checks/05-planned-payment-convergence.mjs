import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
export async function runPlannedPaymentConvergenceChecks(ctx, state) {
  const { admin, rpc } = ctx;
  const { a, d1, d3, now, pubWpId, accBankId, accFoodId } = state;
  // 14. PR 8: Automatic Workplace Planned Payment occurrence convergence live server checks
  const pr8PlanA = `pp-pr8-a-${randomUUID()}`;
  const pr8PlanB = `pp-pr8-b-${randomUUID()}`;
  const pr8Day1 = Date.UTC(2026, 11, 1); // 2026-12-01 UTC start of day
  const pr8Day2 = Date.UTC(2027, 0, 1); // 2027-01-01 UTC start of day
  const pr8Day3 = Date.UTC(2027, 1, 1); // 2027-02-01 UTC start of day
  const pr8Day4 = Date.UTC(2027, 2, 1); // 2027-03-01 UTC start of day

  function assertOccurrenceResolution(result, expected, status = 'applied') {
    assert.equal(result.status, status);
    assert.deepEqual(result.occurrenceResolutions, [
      {
        plannedPaymentId: expected.planId,
        occurrenceDayMs: expected.dayMs,
        proposedJournalId: expected.proposedJournalId,
        canonicalJournalId: expected.canonicalJournalId,
      },
    ]);
  }

  // Helper to build a balanced planned_payment.occurrence_settle action
  function makeOccSettleAction({
    actionId = randomUUID(),
    planId: targetPlanId,
    occurrenceDay,
    journalId,
    status,
    amount,
    reverseTxOrder = false,
    originalPlannedDate = occurrenceDay,
    journalDate = occurrenceDay,
    extraMeta = {},
    inboxRecords = [],
    auditEvents = [],
    plannedPayment = null,
  }) {
    const dr = {
      id: `tx-dr-${randomUUID()}`,
      workplaceId: pubWpId,
      journalId,
      accountId: accFoodId,
      amount,
      transactionType: 'DEBIT',
      currencyCode: 'INR',
      transactionDate: journalDate,
      notes: null,
      exchangeRate: null,
      createdAt: now + 600,
      updatedAt: now + 600,
      deletedAt: null,
    };
    const cr = {
      id: `tx-cr-${randomUUID()}`,
      workplaceId: pubWpId,
      journalId,
      accountId: accBankId,
      amount,
      transactionType: 'CREDIT',
      currencyCode: 'INR',
      transactionDate: journalDate,
      notes: null,
      exchangeRate: null,
      createdAt: now + 600,
      updatedAt: now + 600,
      deletedAt: null,
    };
    const metaJson = {
      originalPlannedDate,
      ...(extraMeta.metaJson ?? {}),
    };
    return {
      actionId,
      clientEditedAt: now + 600,
      // Occurrence claims arbitrate generated cursor progress independently of schedule edits.
      baseRevisions: {},
      dependencies: [`planned_payment:${targetPlanId}`],
      occurrenceClaims: [
        status === 'SKIPPED'
          ? {
              plannedPaymentId: targetPlanId,
              occurrenceDayMs: occurrenceDay,
              kind: 'no_destination',
            }
          : {
              plannedPaymentId: targetPlanId,
              occurrenceDayMs: occurrenceDay,
              kind: 'journal',
              journalId,
              advanceCursor: true,
            },
      ],
      auditEvents,
      entities: {
        journals: [
          {
            id: journalId,
            workplaceId: pubWpId,
            journalDate,
            description: `PR8 ${status}`,
            notes: null,
            currencyCode: 'INR',
            status,
            originalJournalId: null,
            reversingJournalId: null,
            plannedPaymentId: targetPlanId,
            totalAmount: amount,
            transactionCount: 2,
            displayType: 'EXPENSE',
            createdAt: now + 600,
            updatedAt: now + 600,
            deletedAt: null,
          },
        ],
        transactions: reverseTxOrder ? [cr, dr] : [dr, cr],
        journalMetadata: [
          {
            id: `jm-${randomUUID()}`,
            workplaceId: pubWpId,
            journalId,
            importSource: extraMeta.importSource ?? null,
            originalSmsId: extraMeta.originalSmsId ?? null,
            metadataJson: JSON.stringify(metaJson),
            referenceNumber: extraMeta.referenceNumber ?? null,
            captureReviewState: null,
            hasHistoricalSmsEvidence: null,
            createdAt: now + 600,
            updatedAt: now + 600,
          },
        ],
        openItems: [],
        settlementAllocations: [],
        inboxRecords: inboxRecords,
        plannedPayments: plannedPayment ? [plannedPayment] : [],
      },
    };
  }

  // Create two distinct planned payments (pr8PlanA with endDate=pr8Day3 for completion check, pr8PlanB with identical amount/accounts/day)
  const createPr8Plans = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now + 590,
          baseRevisions: {
            [`planned_payment:${pr8PlanA}`]: null,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [],
          entities: {
            plannedPayments: [
              {
                id: pr8PlanA,
                workplaceId: pubWpId,
                name: 'PR8 Plan A',
                description: null,
                amount: 5000,
                currencyCode: 'INR',
                fxMode: null,
                destinationAmount: null,
                fromAccountId: accBankId,
                toAccountId: accFoodId,
                intervalN: 1,
                intervalType: 'MONTHLY',
                startDate: pr8Day1,
                endDate: pr8Day3,
                nextOccurrence: pr8Day1,
                status: 'ACTIVE',
                isAutoPost: false,
                recurrenceDay: 1,
                recurrenceMonth: null,
                createdAt: now + 590,
                updatedAt: now + 590,
                deletedAt: null,
              },
            ],
            journals: [],
            transactions: [],
          },
        },
        {
          actionId: randomUUID(),
          clientEditedAt: now + 591,
          baseRevisions: {
            [`planned_payment:${pr8PlanB}`]: null,
          },
          dependencies: [`account:${accBankId}`, `account:${accFoodId}`],
          auditEvents: [],
          entities: {
            plannedPayments: [
              {
                id: pr8PlanB,
                workplaceId: pubWpId,
                name: 'PR8 Plan B (same amount/accounts/day)',
                description: null,
                amount: 5000,
                currencyCode: 'INR',
                fxMode: null,
                destinationAmount: null,
                fromAccountId: accBankId,
                toAccountId: accFoodId,
                intervalN: 1,
                intervalType: 'MONTHLY',
                startDate: pr8Day1,
                endDate: null,
                nextOccurrence: pr8Day1,
                status: 'ACTIVE',
                isAutoPost: false,
                recurrenceDay: 1,
                recurrenceMonth: null,
                createdAt: now + 591,
                updatedAt: now + 591,
                deletedAt: null,
              },
            ],
            journals: [],
            transactions: [],
          },
        },
      ],
    },
    d1.deviceId,
  );
  assert.equal(createPr8Plans.status, 200);
  assert.equal(createPr8Plans.value.results[0].status, 'applied');
  assert.equal(createPr8Plans.value.results[1].status, 'applied');

  // Helper to build a full SyncPlannedPaymentPayload for occurrence_settle cursor updates
  function makePlanPayload(targetPlanId, name, nextOccurrence, endDate = null) {
    return {
      id: targetPlanId,
      workplaceId: pubWpId,
      name,
      description: null,
      amount: 5000,
      currencyCode: 'INR',
      fxMode: null,
      destinationAmount: null,
      fromAccountId: accBankId,
      toAccountId: accFoodId,
      intervalN: 1,
      intervalType: 'MONTHLY',
      startDate: pr8Day1,
      endDate,
      nextOccurrence,
      status: 'ACTIVE',
      isAutoPost: false,
      recurrenceDay: 1,
      recurrenceMonth: null,
      createdAt: now + 590,
      updatedAt: now + 600,
      deletedAt: null,
    };
  }

  // 14a. Duplicate PLANNED generation converges as an applied bundle with a canonical journal mapping.
  const jrnPlannedA1 = `jrn-pr8-p1-${randomUUID()}`;
  const jrnPlannedA1Dup = `jrn-pr8-p1-dup-${randomUUID()}`;
  const dupPlannedActId = randomUUID();
  const genPlanned1 = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day1,
          journalId: jrnPlannedA1,
          status: 'PLANNED',
          amount: 5000,
          plannedPayment: makePlanPayload(pr8PlanA, 'PR8 Plan A', pr8Day4, pr8Day3), // Incoming cursor skips ahead; server keeps the computed next occurrence (pr8Day2).
        }),
      ],
    },
    d1.deviceId,
  );
  assert.equal(genPlanned1.status, 200);
  assert.equal(
    genPlanned1.value.results[0].status,
    'applied',
    JSON.stringify(genPlanned1.value.results[0]),
  );

  // Device 3 generates duplicate PLANNED for same (workplaceId, pr8PlanA, pr8Day1) with stale nextOccurrence
  const dupPlannedPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        makeOccSettleAction({
          actionId: dupPlannedActId,
          planId: pr8PlanA,
          occurrenceDay: pr8Day1,
          journalId: jrnPlannedA1Dup,
          status: 'PLANNED',
          amount: 5000,
          plannedPayment: makePlanPayload(pr8PlanA, 'PR8 Plan A', pr8Day1, pr8Day3), // Stale cursor must not regress
        }),
      ],
    },
    d3.deviceId,
  );
  assert.equal(dupPlannedPush.status, 200);
  assertOccurrenceResolution(dupPlannedPush.value.results[0], {
    planId: pr8PlanA,
    dayMs: pr8Day1,
    proposedJournalId: jrnPlannedA1Dup,
    canonicalJournalId: jrnPlannedA1,
  });

  // Idempotent retry after lost response returns identical receipt verbatim
  const dupPlannedRetry = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        makeOccSettleAction({
          actionId: dupPlannedActId,
          planId: pr8PlanA,
          occurrenceDay: pr8Day1,
          journalId: jrnPlannedA1Dup,
          status: 'PLANNED',
          amount: 5000,
        }),
      ],
    },
    d3.deviceId,
  );
  assert.equal(dupPlannedRetry.status, 200);
  assertOccurrenceResolution(
    dupPlannedRetry.value.results[0],
    {
      planId: pr8PlanA,
      dayMs: pr8Day1,
      proposedJournalId: jrnPlannedA1Dup,
      canonicalJournalId: jrnPlannedA1,
    },
    'duplicate_idempotent',
  );

  // 14b. Rule 2 & Rule 3 & Rule 4: Device 1 posts Day 2, Device 3 sends (i) late PLANNED -> converged to POSTED,
  //      (ii) matching POSTED with reversed line order + new audit + new non-conflicting evidence -> converged & merged!
  const jrnPostedD2Canon = `jrn-pr8-d2-canon-${randomUUID()}`;
  const jrnLatePlannedD2 = `jrn-pr8-d2-late-${randomUUID()}`;
  const jrnMatchPostedD2 = `jrn-pr8-d2-match-${randomUUID()}`;
  const auditCanonD2 = `aud-pr8-canon-${randomUUID()}`;
  const auditMergeD2 = `aud-pr8-merge-${randomUUID()}`;
  const postDay2Canon = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day2,
          journalId: jrnPostedD2Canon,
          status: 'POSTED',
          amount: 5000,
          reverseTxOrder: false,
          extraMeta: {
            metaJson: {
              transactionCapture: {
                sources: [
                  {
                    channel: 'sms',
                    sourceId: 'sms-d1',
                    fingerprint: 'fp-d1',
                  },
                ],
              },
            },
          },
          auditEvents: [
            {
              id: auditCanonD2,
              workplaceId: pubWpId,
              entityType: 'journal',
              entityId: jrnPostedD2Canon,
              action: 'CREATE',
              changes: JSON.stringify({
                schemaVersion: 2,
                action: 'CREATE',
              }),
              timestamp: now + 610,
              createdAt: now + 610,
              source: 'app',
              eventType: 'journal.posted',
              correlationId: null,
            },
          ],
        }),
      ],
    },
    d1.deviceId,
  );
  assert.equal(postDay2Canon.status, 200);
  assert.equal(postDay2Canon.value.results[0].status, 'applied');
  const lateAndMatchPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day2,
          journalId: jrnLatePlannedD2,
          status: 'PLANNED',
          amount: 5000,
        }),
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day2,
          journalId: jrnMatchPostedD2,
          status: 'POSTED',
          amount: 5000,
          reverseTxOrder: true,
          // Reversed transaction line order + different tx IDs
          extraMeta: {
            referenceNumber: 'UTR-PR8-MERGE',
            metaJson: {
              transactionCapture: {
                sources: [
                  {
                    channel: 'sms',
                    sourceId: 'sms-d1',
                    fingerprint: 'fp-d1',
                  },
                  // duplicate -> must not dupe
                  {
                    channel: 'notification',
                    sourceId: 'notif-d3',
                    fingerprint: 'fp-d3',
                  }, // new -> must merge
                ],
              },
            },
          },
          auditEvents: [
            {
              id: auditMergeD2,
              workplaceId: pubWpId,
              entityType: 'journal',
              entityId: jrnMatchPostedD2,
              action: 'CREATE',
              changes: JSON.stringify({
                schemaVersion: 2,
                action: 'CREATE',
              }),
              timestamp: now + 620,
              createdAt: now + 620,
              source: 'app',
              eventType: 'journal.posted',
              correlationId: null,
            },
          ],
        }),
      ],
    },
    d3.deviceId,
  );
  assert.equal(lateAndMatchPush.status, 200);
  assertOccurrenceResolution(lateAndMatchPush.value.results[0], {
    planId: pr8PlanA,
    dayMs: pr8Day2,
    proposedJournalId: jrnLatePlannedD2,
    canonicalJournalId: jrnPostedD2Canon,
  });
  assertOccurrenceResolution(lateAndMatchPush.value.results[1], {
    planId: pr8PlanA,
    dayMs: pr8Day2,
    proposedJournalId: jrnMatchPostedD2,
    canonicalJournalId: jrnPostedD2Canon,
  });

  // Verify merged metadata & audit log on canonical journal (and no duplicate sources!)
  const { data: canonMetaRows } = await admin
    .from('workplace_journal_metadata')
    .select('*')
    .eq('workplace_id', pubWpId)
    .eq('journal_id', jrnPostedD2Canon);
  assert.equal(canonMetaRows.length, 1);
  assert.equal(canonMetaRows[0].reference_number, 'UTR-PR8-MERGE');
  const mergedSources = JSON.parse(canonMetaRows[0].metadata_json).transactionCapture.sources;
  assert.equal(mergedSources.length, 2);
  const { data: mergedAuditRows } = await admin
    .from('workplace_audit_logs')
    .select('id, entity_id')
    .eq('workplace_id', pubWpId)
    .in('id', [auditCanonD2, auditMergeD2]);
  assert.equal(mergedAuditRows.length, 2);
  assert.equal(mergedAuditRows.find(r => r.id === auditMergeD2).entity_id, jrnPostedD2Canon);

  // 14c. Rule 5: Diverging POSTED on Day 2 (amount 5500 != 5000) -> planned_occurrence_diverged conflict
  const jrnDivergeD2 = `jrn-pr8-d2-div-${randomUUID()}`;
  const divergePush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day2,
          journalId: jrnDivergeD2,
          status: 'POSTED',
          amount: 5500,
        }),
      ],
    },
    d3.deviceId,
  );
  assert.equal(divergePush.status, 200);
  assert.equal(divergePush.value.results[0].status, 'conflict');
  assert.equal(divergePush.value.results[0].conflict.conflictReason, 'planned_occurrence_diverged');
  assert.equal(divergePush.value.results[0].conflict.aggregateKey, `journal:${jrnPostedD2Canon}`);

  // 14d. Rule 6: Schedule completion when settling Day 3 (endDate = pr8Day3) -> nextOccurrence = pr8Day4, status = COMPLETED
  //      Also verify late PLANNED against SKIPPED returns SKIPPED as canonical.
  const jrnSkippedD3 = `jrn-pr8-d3-skip-${randomUUID()}`;
  const jrnLatePlannedD3 = `jrn-pr8-d3-late-${randomUUID()}`;
  const skipAndComplete = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d1.deviceId,
      p_actions: [
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day3,
          journalId: jrnSkippedD3,
          status: 'SKIPPED',
          amount: 5000,
        }),
        makeOccSettleAction({
          planId: pr8PlanA,
          occurrenceDay: pr8Day3,
          journalId: jrnLatePlannedD3,
          status: 'PLANNED',
          amount: 5000,
        }),
      ],
    },
    d1.deviceId,
  );
  assert.equal(skipAndComplete.status, 200);
  assert.equal(skipAndComplete.value.results[0].status, 'applied');
  assertOccurrenceResolution(skipAndComplete.value.results[1], {
    planId: pr8PlanA,
    dayMs: pr8Day3,
    proposedJournalId: jrnLatePlannedD3,
    canonicalJournalId: jrnSkippedD3,
  });
  const { data: completedPlan, error: completedPlanErr } = await admin
    .from('workplace_planned_payments')
    .select('next_occurrence_ms, status')
    .eq('workplace_id', pubWpId)
    .eq('id', pr8PlanA)
    .single();
  assert.ifError(completedPlanErr);
  assert.equal(completedPlan.next_occurrence_ms, pr8Day4);
  assert.equal(completedPlan.status, 'COMPLETED');

  // 14e. Rule 7: Distinct plannedPaymentId (pr8PlanB) settles separately even with identical amount, accounts, and occurrenceDay
  const jrnPlanBD2 = `jrn-pr8-planb-d2-${randomUUID()}`;
  const distinctPlanPush = await rpc(
    a.session,
    'push_workplace_actions',
    {
      p_workplace_id: pubWpId,
      p_origin_device_id: d3.deviceId,
      p_actions: [
        makeOccSettleAction({
          planId: pr8PlanB,
          occurrenceDay: pr8Day2,
          journalId: jrnPlanBD2,
          status: 'POSTED',
          amount: 5000,
        }),
      ],
    },
    d3.deviceId,
  );
  assert.equal(distinctPlanPush.status, 200);
  assert.equal(distinctPlanPush.value.results[0].status, 'applied');
  console.log(
    'PR 8 live Planned Payment occurrence convergence, evidence/audit merge, idempotent retry, cursor completion, and distinct-plan checks passed.',
  );
  return state;
}
