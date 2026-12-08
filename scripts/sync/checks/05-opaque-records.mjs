import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const forbiddenSqlSymbols = [
  'entity_wire_map',
  'entity_wire_keys',
  'serialize_entity_',
  'upsert_account_row',
  'upsert_account_metadata_row',
  'upsert_account_matcher_row',
  'upsert_budget_row',
  'upsert_budget_scope_row',
  'upsert_planned_payment_row',
  'upsert_journal_row',
  'upsert_transaction_row',
  'upsert_journal_metadata_row',
  'upsert_person_row',
  'upsert_person_account_row',
  'upsert_open_item_row',
  'upsert_settlement_allocation_row',
  'upsert_inbox_record_row',
  'validate_publish_chunk_records',
  'validate_write_bundle',
  'assert_allowed_keys',
  'assert_no_excluded_json_keys',
  'assert_active_references',
  'assert_posted_journal_balanced',
  'currency_precision',
  'assert_journal_reversal_invariants',
  'get_aggregate_state',
  'check_dependency_exists',
  'get_journal_conflict_state',
  'build_action_conflict',
  'extract_occurrence_day_ms',
  'assert_planned_occurrence_safe',
  'get_planned_occurrence_canonical',
  'journal_financial_entries_match',
  'merge_planned_occurrence_evidence',
  'compute_next_occurrence_ms',
  'advance_planned_payment_cursor',
  'reconcile_planned_occurrence_claim',
];

export async function runOpaqueRecordChecks(ctx) {
  const user = await ctx.signUp();
  const device = await ctx.enroll(user);
  const workplaceId = ctx.randomUUID();
  const opaqueAccount = {
    recordKey: 'account:unvalidated',
    payload: {
      amount: 'not-a-number',
      currencyCode: 'NOT_A_CURRENCY',
      references: ['missing-account', 'missing-budget'],
      extraClientField: { preserved: ['exactly', { as: 'sent' }] },
    },
  };
  const auditPayload = {
    type: 'legacy_import',
    financialChanges: [{ amount: 'opaque', precision: -9 }],
    unknownField: { retained: true },
  };

  const published = await ctx.publish(user, device, {
    workplaceId,
    records: [
      { recordKey: `workplace:${workplaceId}`, payload: { name: 'Opaque records' } },
      opaqueAccount,
    ],
    auditEvents: [{ id: 'opaque:history', payload: auditPayload }],
  });
  const incarnationId = published.incarnationId;

  const occurrence = 'schedule:shared:2026-12-01';
  const competingJournals = [
    {
      recordKey: 'journal:device-a',
      baseRevision: null,
      deleted: false,
      payload: {
        status: 'INVALID_FOR_FINANCE',
        plannedPaymentId: 'same-plan',
        scheduledOccurrence: occurrence,
        entries: [{ amount: '10.00', accountId: 'missing-a' }],
      },
    },
    {
      recordKey: 'journal:device-b',
      baseRevision: null,
      deleted: false,
      payload: {
        status: 'ALSO_INVALID',
        plannedPaymentId: 'same-plan',
        scheduledOccurrence: occurrence,
        entries: [{ amount: '-900', accountId: 'missing-b' }],
      },
    },
  ];
  const action = {
    actionId: ctx.randomUUID(),
    clientEditedAt: 30_000,
    writes: competingJournals,
    auditEvents: [{ id: 'opaque:push', payload: auditPayload }],
  };

  const pushed = await ctx.push(user, device, workplaceId, incarnationId, [action]);
  assert.equal(pushed.status, 200, JSON.stringify(pushed.value));
  assert.equal(pushed.value.results[0].status, 'applied');
  assert.deepEqual(
    pushed.value.results[0].newRevisions,
    { 'journal:device-a': 1, 'journal:device-b': 1 },
  );

  const { data: records, error: recordsError } = await ctx.admin
    .from('workplace_records')
    .select('record_key,revision,deleted,payload')
    .eq('workplace_id', workplaceId)
    .in('record_key', [
      'account:unvalidated',
      'journal:device-a',
      'journal:device-b',
    ])
    .order('record_key');
  assert.ifError(recordsError);
  assert.equal(records.length, 3);
  assert.deepEqual(
    records.find(record => record.record_key === 'account:unvalidated').payload,
    opaqueAccount.payload,
  );
  assert.deepEqual(
    records.filter(record => record.record_key.startsWith('journal:')).map(record => record.record_key),
    ['journal:device-a', 'journal:device-b'],
  );
  assert.ok(records.every(record => record.revision === 1 && record.deleted === false));

  const { data: audit, error: auditError } = await ctx.admin
    .from('workplace_audit_events')
    .select('id,payload')
    .eq('workplace_id', workplaceId)
    .eq('id', 'opaque:history')
    .single();
  assert.ifError(auditError);
  assert.deepEqual(audit.payload, auditPayload);

  const migration = readFileSync(
    'supabase/migrations/20261212000000_workplace_sync.sql',
    'utf8',
  ).toLowerCase();
  for (const symbol of forbiddenSqlSymbols) {
    assert.equal(migration.includes(symbol), false, `Legacy SQL logic remains: ${symbol}`);
  }

  return { workplaceId, occurrence, action };
}
