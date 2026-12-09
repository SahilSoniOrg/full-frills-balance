import assert from 'node:assert/strict';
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

  const pushed = await ctx.push(user, device, workplaceId, [action]);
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

  return { workplaceId, occurrence, action };
}
