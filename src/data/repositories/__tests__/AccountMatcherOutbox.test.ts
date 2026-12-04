import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { createAccount } from '@/src/services/accounts/accountCommands';
import {
  forgetAccountMatcher,
  saveAccountMatcher,
  setAccountMatcherEnabled,
} from '@/src/services/accounts/accountMatcherCommands';
import { mergeAccounts } from '@/src/services/accounts/accountMergeCommands';
import { preferences } from '@/src/services/preferences';
import type {
  SyncAccountMatcherDeletePayload,
  SyncAccountMatcherUpsertPayload,
} from '@/src/services/sync/accountMatcherSyncPayload';
import type { SyncAccountMergePayload } from '@/src/services/sync/accountSyncPayload';
import { formatSyncAggregateKey } from '@/src/services/sync/outboxContracts';
import { resetDatabase } from '@/src/testing/resetDatabase';
import type { AccountMatcherDefinitionV1 } from '@/src/types/accountMatcher';
import { AccountType } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';

const wp = 'wp-account-matcher-outbox' as WorkplaceId;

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
    expect(actions.map(action => action.kind)).toEqual([
      'account.upsert',
      'account_matcher.upsert',
      'account_matcher.upsert',
      'account_matcher.upsert',
      'account_matcher.upsert',
    ]);

    const [accountAction, createAction, updateAction, disableAction, enableAction] = actions;
    const accountKey = formatSyncAggregateKey('account', account.id);
    const matcherKey = formatSyncAggregateKey('account_matcher', matcher.id);

    for (const action of [createAction, updateAction, disableAction, enableAction]) {
      expect(action.primaryAggregateKey).toBe(matcherKey);
      expect(action.aggregateKeys).toEqual([matcherKey]);
      expect(action.dependencies).toEqual([accountKey]);
      expect(action.auditEvents).toHaveLength(1);
      expect(action.auditEvents[0].entityType).toBe('account_matcher');
      expect(action.auditEvents[0].entityId).toBe(matcher.id);
    }

    const createPayload = createAction.payload as SyncAccountMatcherUpsertPayload;
    expect(createPayload.accountMatcher).toEqual({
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
    expect('_status' in createPayload.accountMatcher).toBe(false);
    expect('_changed' in createPayload.accountMatcher).toBe(false);
    expect(createAction.auditEvents[0].eventType).toBe('account_matcher.created');
    expect(createAction.prerequisiteActionIds).toContain(accountAction.actionId);

    const updatePayload = updateAction.payload as SyncAccountMatcherUpsertPayload;
    expect(updatePayload.accountMatcher.definitionJson).toBe(JSON.stringify(UPDATED_DEFINITION));
    expect(updateAction.auditEvents[0].eventType).toBe('account_matcher.updated');
    expect(updateAction.prerequisiteActionIds).toContain(createAction.actionId);

    const disablePayload = disableAction.payload as SyncAccountMatcherUpsertPayload;
    expect(disablePayload.accountMatcher.isEnabled).toBe(false);
    expect(disableAction.auditEvents[0].eventType).toBe('account_matcher.disabled');
    expect(disableAction.prerequisiteActionIds).toContain(updateAction.actionId);

    const enablePayload = enableAction.payload as SyncAccountMatcherUpsertPayload;
    expect(enablePayload.accountMatcher.isEnabled).toBe(true);
    expect(enableAction.auditEvents[0].eventType).toBe('account_matcher.enabled');
    expect(enableAction.prerequisiteActionIds).toContain(disableAction.actionId);
  });

  it('enqueues account_matcher.delete tombstone alongside workplace_settings.update on forget', async () => {
    const account = await createAsset('Card');
    const matcher = await saveAccountMatcher(wp, {
      accountId: account.id,
      definition: DEFINITION,
    });
    await forgetAccountMatcher(wp, matcher.id);

    const actions = await syncOutboxRepository.listActions(wp);
    const deleteAction = actions.find(action => action.kind === 'account_matcher.delete');
    const settingsAction = actions.find(action => action.kind === 'workplace_settings.update');
    const createAction = actions.find(action => action.kind === 'account_matcher.upsert')!;

    expect(deleteAction).toBeDefined();
    expect(settingsAction).toBeDefined();
    expect(deleteAction!.primaryAggregateKey).toBe(
      formatSyncAggregateKey('account_matcher', matcher.id),
    );
    expect(deleteAction!.aggregateKeys).toEqual([
      formatSyncAggregateKey('account_matcher', matcher.id),
    ]);
    expect(deleteAction!.dependencies).toEqual([formatSyncAggregateKey('account', account.id)]);
    expect(deleteAction!.prerequisiteActionIds).toContain(createAction.actionId);

    const payload = deleteAction!.payload as SyncAccountMatcherDeletePayload;
    expect(payload).toEqual({
      tombstone: {
        entityType: 'account_matcher',
        entityId: matcher.id,
        workplaceId: wp,
        deletedAt: expect.any(Number),
      },
    });
    expect(deleteAction!.auditEvents).toHaveLength(1);
    expect(deleteAction!.auditEvents[0].eventType).toBe('account_matcher.forgotten');
    expect(deleteAction!.auditEvents[0].action).toBe('DELETE');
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
    const matcherActions = actions.filter(action => action.kind.startsWith('account_matcher.'));
    expect(matcherActions.map(action => action.kind)).toEqual([
      'account_matcher.upsert',
      'account_matcher.upsert',
    ]);

    const moveAction = matcherActions[1];
    expect(moveAction.dependencies).toEqual([formatSyncAggregateKey('account', target.id)]);
    expect((moveAction.payload as SyncAccountMatcherUpsertPayload).accountMatcher.accountId).toBe(
      target.id,
    );
    expect(moveAction.auditEvents.map(event => event.eventType)).toEqual(['account_matcher.moved']);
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
    expect(added.map(action => action.kind)).toEqual([
      'account_matcher.delete',
      'account_matcher.upsert',
    ]);

    const [deleteAction, upsertAction] = added;
    expect((deleteAction.payload as SyncAccountMatcherDeletePayload).tombstone).toMatchObject({
      entityType: 'account_matcher',
      entityId: moving.id,
      workplaceId: wp,
    });
    expect(deleteAction.auditEvents.map(event => event.eventType)).toEqual([
      'account_matcher.forgotten',
    ]);

    const upsertPayload = upsertAction.payload as SyncAccountMatcherUpsertPayload;
    expect(upsertPayload.accountMatcher.id).toBe(targetMatcher.id);
    expect(upsertPayload.accountMatcher.isEnabled).toBe(false);
    expect(upsertAction.auditEvents.map(event => event.eventType)).toEqual([
      'account_matcher.disabled',
    ]);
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
    expect(added.filter(action => action.kind.startsWith('account_matcher.'))).toEqual([]);

    const mergeAction = added.find(action => action.kind === 'account.merge');
    expect(mergeAction).toBeDefined();
    const payload = mergeAction!.payload as SyncAccountMergePayload;
    expect(payload.accountMatchers.map(matcher => matcher.id)).toEqual(
      expect.arrayContaining([sourceOnly.id, targetColliding.id]),
    );
    expect(payload.deletedAccountMatcherTombstones).toEqual([
      expect.objectContaining({
        entityType: 'account_matcher',
        entityId: sourceColliding.id,
        workplaceId: wp,
      }),
    ]);
  });
});
