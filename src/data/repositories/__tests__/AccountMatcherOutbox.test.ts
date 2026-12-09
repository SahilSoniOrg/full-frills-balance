import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { createAccount } from '@/src/services/accounts/accountCommands';
import {
  forgetAccountMatcher,
  saveAccountMatcher,
  setAccountMatcherEnabled,
} from '@/src/services/accounts/accountMatcherCommands';
import { mergeAccounts } from '@/src/services/accounts/accountMergeCommands';
import { preferences } from '@/src/services/preferences';
import { formatRecordKey } from '@/src/domain/sync/keys';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import { linkWorkplaceToCloud } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import type { SyncAccountMatcherPayload, SyncAuditLogPayload } from '@/src/domain/sync/records';
import type { AccountMatcherDefinitionV1 } from '@/src/types/accountMatcher';
import { AccountType } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';

const wp = 'wp-account-matcher-outbox' as WorkplaceId;

function matcherWrite(action: SyncOutboxActionRecord, deleted = false) {
  return action.writes.find(
    write => write.recordKey.startsWith('account_matcher:') && write.deleted === deleted,
  );
}

function auditPayloads(action: SyncOutboxActionRecord): SyncAuditLogPayload[] {
  return action.writes
    .filter(write => write.recordKey.startsWith('audit_log:') && write.payload)
    .map(write => write.payload as SyncAuditLogPayload);
}

function auditPayload(action: SyncOutboxActionRecord) {
  return auditPayloads(action)[0];
}

function liveMatcher(action: SyncOutboxActionRecord): SyncAccountMatcherPayload | undefined {
  const payload = matcherWrite(action)?.payload;
  return payload && 'definitionJson' in payload ? payload : undefined;
}

const DEFINITION: AccountMatcherDefinitionV1 = {
  version: 1,
  sender: { op: 'contains', value: 'VM-FEDBNK' },
  body: { kind: 'fragments', fragments: ['credited to'] },
};

const UPDATED_DEFINITION: AccountMatcherDefinitionV1 = {
  version: 1,
  sender: { op: 'contains', value: 'VM-FEDBNK' },
  body: { kind: 'fragments', fragments: ['credited to', 'acct 1234'] },
};

async function createAsset(name: string) {
  return createAccount(wp, {
    name,
    accountType: AccountType.ASSET,
    currencyCode: 'INR',
    workplaceId: wp,
  });
}

describe('AccountMatcher sync outbox', () => {
  beforeEach(async () => {
    await resetDatabase();
    await workplaceRepository.create({
      id: wp,
      name: 'Books',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
    });
    await linkWorkplaceToCloud(wp);
    preferences.workplace.clear(wp);
  });

  afterEach(() => {
    preferences.workplace.clear(wp);
  });

  it('enqueues account_matcher.upsert for create, update, disable, enable, and skips no-ops', async () => {
    const account = await createAsset('Checking');
    const matcher = await saveAccountMatcher(wp, {
      accountId: account.id,
      definition: DEFINITION,
      provenance: 'manual',
    });

    // Idempotent duplicate create on the same account is a no-op.
    const duplicate = await saveAccountMatcher(wp, {
      accountId: account.id,
      definition: {
        version: 1,
        sender: { op: 'contains', value: ' vm-fedbnk ' },
        body: { kind: 'fragments', fragments: ['CREDITED   TO'] },
      },
    });
    expect(duplicate.id).toBe(matcher.id);

    await saveAccountMatcher(wp, {
      id: matcher.id,
      accountId: account.id,
      definition: UPDATED_DEFINITION,
    });
    // No-op update with identical definition emits no action.
    await saveAccountMatcher(wp, {
      id: matcher.id,
      accountId: account.id,
      definition: UPDATED_DEFINITION,
    });

    await setAccountMatcherEnabled(wp, matcher.id, false);
    // No-op disable emits no action.
    await setAccountMatcherEnabled(wp, matcher.id, false);
    await setAccountMatcherEnabled(wp, matcher.id, true);

    const actions = await syncOutboxRepository.listActions(wp);

    const [, createAction, updateAction, disableAction, enableAction] = actions;
    const matcherKey = formatRecordKey('account_matcher', matcher.id);

    for (const action of [createAction, updateAction, disableAction, enableAction]) {
      expect(
        action.writes
          .filter(write => !write.recordKey.startsWith('audit_log:'))
          .map(write => write.recordKey),
      ).toEqual([matcherKey]);
      expect(auditPayloads(action)).toHaveLength(1);
      expect(auditPayload(action)?.entityType).toBe('account_matcher');
      expect(auditPayload(action)?.entityId).toBe(matcher.id);
    }

    const createPayload = matcherWrite(createAction)?.payload;
    expect(createPayload).toEqual({
      id: matcher.id,
      workplaceId: wp,
      accountId: account.id,
      definitionJson: JSON.stringify(DEFINITION),
      conditionsKey: JSON.stringify({
        sender: 'vm-fedbnk',
        body: { kind: 'fragments', fragments: ['credited to'] },
      }),
      isEnabled: true,
      provenance: 'manual',
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
    });
    expect(createPayload && '_status' in createPayload).toBe(false);
    expect(auditPayload(createAction)?.eventType).toBe('account_matcher.created');

    expect(liveMatcher(updateAction)?.definitionJson).toBe(JSON.stringify(UPDATED_DEFINITION));
    expect(auditPayload(updateAction)?.eventType).toBe('account_matcher.updated');

    expect(liveMatcher(disableAction)?.isEnabled).toBe(false);
    expect(auditPayload(disableAction)?.eventType).toBe('account_matcher.disabled');

    expect(liveMatcher(enableAction)?.isEnabled).toBe(true);
    expect(auditPayload(enableAction)?.eventType).toBe('account_matcher.enabled');
  });

  it('enqueues account_matcher.delete tombstone alongside workplace_settings.update on forget', async () => {
    const account = await createAsset('Card');
    const matcher = await saveAccountMatcher(wp, {
      accountId: account.id,
      definition: DEFINITION,
    });
    await forgetAccountMatcher(wp, matcher.id);

    const actions = await syncOutboxRepository.listActions(wp);
    const forgetAction = actions.find(action => action.writes.some(write => write.deleted));

    expect(forgetAction).toBeDefined();
    expect(
      forgetAction!.writes
        .filter(write => !write.recordKey.startsWith('audit_log:'))
        .map(write => write.recordKey),
    ).toEqual([
      formatRecordKey('account_matcher', matcher.id),
      formatRecordKey('workplace_settings', wp),
    ]);
    expect(matcherWrite(forgetAction!, true)).toMatchObject({
      deleted: true,
      payload: {
        id: matcher.id,
        workplaceId: wp,
      },
    });
    expect(auditPayloads(forgetAction!).map(event => event.eventType)).toEqual(
      expect.arrayContaining(['account_matcher.forgotten']),
    );
    expect(
      auditPayloads(forgetAction!).find(event => event.eventType === 'account_matcher.forgotten')
        ?.action,
    ).toBe('DELETE');
  });

  it('enqueues move without collision as account_matcher.upsert targeting the new account', async () => {
    const source = await createAsset('Source');
    const target = await createAsset('Target');
    const matcher = await saveAccountMatcher(wp, {
      accountId: source.id,
      definition: DEFINITION,
    });
    const moved = await saveAccountMatcher(wp, {
      accountId: target.id,
      definition: DEFINITION,
      moveMatcherId: matcher.id,
    });
    expect(moved.id).toBe(matcher.id);

    const actions = await syncOutboxRepository.listActions(wp);
    const matcherActions = actions.filter(action => matcherWrite(action));

    const moveAction = matcherActions[1];
    expect(liveMatcher(moveAction)?.accountId).toBe(target.id);
    expect(auditPayloads(moveAction).map(event => event.eventType)).toEqual([
      'account_matcher.moved',
    ]);
  });

  it('enqueues delete tombstone on loser and disabled upsert on survivor when move coalesces', async () => {
    const source = await createAsset('Source');
    const target = await createAsset('Target');
    const moving = await saveAccountMatcher(wp, {
      accountId: source.id,
      definition: DEFINITION,
      isEnabled: false,
    });
    const targetMatcher = await saveAccountMatcher(wp, {
      accountId: target.id,
      definition: DEFINITION,
      isEnabled: true,
    });

    const beforeCount = (await syncOutboxRepository.listActions(wp)).length;
    const saved = await saveAccountMatcher(wp, {
      accountId: target.id,
      definition: DEFINITION,
      moveMatcherId: moving.id,
    });
    expect(saved.id).toBe(targetMatcher.id);

    const added = (await syncOutboxRepository.listActions(wp)).slice(beforeCount);
    expect(added).toHaveLength(1);
    const coalesceAction = added[0]!;
    const deleteWrite = matcherWrite(coalesceAction, true);
    expect(deleteWrite?.recordKey).toBe(formatRecordKey('account_matcher', moving.id));
    expect(liveMatcher(coalesceAction)?.id).toBe(targetMatcher.id);
    expect(liveMatcher(coalesceAction)?.isEnabled).toBe(false);
    expect(auditPayloads(coalesceAction).map(event => event.eventType)).toEqual(
      expect.arrayContaining(['account_matcher.forgotten', 'account_matcher.disabled']),
    );
  });

  it('bundles merged matchers inside account.merge without emitting standalone matcher actions', async () => {
    const source = await createAsset('Source');
    const target = await createAsset('Target');
    const sourceOnly = await saveAccountMatcher(wp, {
      accountId: source.id,
      definition: UPDATED_DEFINITION,
    });
    const sourceColliding = await saveAccountMatcher(wp, {
      accountId: source.id,
      definition: DEFINITION,
      isEnabled: false,
    });
    const targetColliding = await saveAccountMatcher(wp, {
      accountId: target.id,
      definition: DEFINITION,
      isEnabled: true,
    });

    const beforeCount = (await syncOutboxRepository.listActions(wp)).length;
    await mergeAccounts(wp, target.id, [source.id]);

    const added = (await syncOutboxRepository.listActions(wp)).slice(beforeCount);

    const mergeAction = added.find(action =>
      action.writes.some(
        write =>
          write.recordKey === formatRecordKey('account', source.id) &&
          write.payload != null &&
          'deletedAt' in write.payload &&
          write.payload.deletedAt !== null,
      ),
    );
    expect(mergeAction).toBeDefined();
    expect(
      mergeAction!.writes
        .filter(write => write.recordKey.startsWith('account_matcher:') && !write.deleted)
        .map(write => (write.payload != null && 'id' in write.payload ? write.payload.id : '')),
    ).toEqual(expect.arrayContaining([sourceOnly.id, targetColliding.id]));
    expect(
      mergeAction!.writes.some(
        write =>
          write.deleted &&
          write.recordKey === formatRecordKey('account_matcher', sourceColliding.id),
      ),
    ).toBe(true);
  });
});
