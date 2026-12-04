import { runAccountingWriteSession } from '@/src/data/repositories/AccountingWriteSession';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { personWriteRepository } from '@/src/data/repositories/people';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import {
  createPerson,
  createPersonWithReceivable,
  ensurePersonAccount,
  linkExistingAccount,
  setPersonArchived,
  unlinkExistingAccount,
  updatePerson,
} from '@/src/services/people';
import { formatSyncAggregateKey } from '@/src/services/sync/outboxContracts';
import type {
  SyncPersonAccountUnlinkPayload,
  SyncPersonCreateLinkedPayload,
  SyncPersonUpsertPayload,
} from '@/src/services/sync/personSyncPayload';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';

const wp = 'wp-people-outbox' as WorkplaceId;

describe('Person and PersonAccount sync outbox', () => {
  beforeEach(async () => resetDatabase());

  it('enqueues person.upsert with allowlisted fields and audit events for create, update, archive, and unarchive', async () => {
    const person = await createPerson(wp, {
      name: '  Ada  ',
      notes: 'Roommate',
      color: '#10B981',
      defaultCurrencyCode: 'inr',
      paymentHandle: 'ada@upi',
      phone: '+91 90000 00000',
      email: 'ada@example.com',
      isPinned: true,
    });
    await updatePerson(wp, person.id, { name: 'Ada Lovelace', notes: '   ' });
    await setPersonArchived(wp, person.id, true);
    await setPersonArchived(wp, person.id, false);

    const actions = await syncOutboxRepository.listActions(wp);
    expect(actions).toHaveLength(4);
    expect(actions.map(a => a.kind)).toEqual([
      'person.upsert',
      'person.upsert',
      'person.upsert',
      'person.upsert',
    ]);

    const personKey = formatSyncAggregateKey('person', person.id);
    for (const action of actions) {
      expect(action.primaryAggregateKey).toBe(personKey);
      expect(action.aggregateKeys).toEqual([personKey]);
      expect(action.dependencies).toEqual([]);
      expect(action.auditEvents).toHaveLength(1);
      expect(action.auditEvents[0].entityType).toBe('person');
      expect(action.auditEvents[0].entityId).toBe(person.id);
    }

    const createPayload = actions[0].payload as SyncPersonUpsertPayload;
    expect(createPayload.person).toEqual({
      id: person.id,
      workplaceId: wp,
      name: 'Ada',
      notes: 'Roommate',
      icon: null,
      color: '#10B981',
      defaultCurrencyCode: 'INR',
      paymentHandle: 'ada@upi',
      phone: '+91 90000 00000',
      email: 'ada@example.com',
      isPinned: true,
      archivedAt: null,
      createdAt: expect.any(Number),
      updatedAt: expect.any(Number),
      deletedAt: null,
    });
    expect('_status' in createPayload.person).toBe(false);
    expect('_changed' in createPayload.person).toBe(false);

    const updatePayload = actions[1].payload as SyncPersonUpsertPayload;
    expect(updatePayload.person.name).toBe('Ada Lovelace');
    expect(updatePayload.person.notes).toBeNull();

    const archivePayload = actions[2].payload as SyncPersonUpsertPayload;
    expect(typeof archivePayload.person.archivedAt).toBe('number');

    const unarchivePayload = actions[3].payload as SyncPersonUpsertPayload;
    expect(unarchivePayload.person.archivedAt).toBeNull();
    expect(actions[1].prerequisiteActionIds).toContain(actions[0].actionId);
    expect(actions[2].prerequisiteActionIds).toContain(actions[1].actionId);
    expect(actions[3].prerequisiteActionIds).toContain(actions[2].actionId);
  });

  it('enqueues person.create_linked with the existing account as a dependency when creating with initialAccountId', async () => {
    const account = await accountWriteRepository.create({
      workplaceId: wp,
      name: 'Ada Receivable',
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.RECEIVABLE,
      currencyCode: 'INR',
    });
    const person = await createPerson(wp, { name: 'Ada', initialAccountId: account.id });

    const actions = await syncOutboxRepository.listActions(wp);
    expect(actions.map(a => a.kind)).toEqual(['account.upsert', 'person.create_linked']);

    const [accountAction, createLinked] = actions;
    expect(createLinked.primaryAggregateKey).toBe(formatSyncAggregateKey('person', person.id));
    expect(createLinked.aggregateKeys).toEqual([
      formatSyncAggregateKey('person', person.id),
      expect.stringMatching(/^person_account:/),
    ]);
    expect(createLinked.dependencies).toEqual([formatSyncAggregateKey('account', account.id)]);
    expect(createLinked.prerequisiteActionIds).toEqual(
      expect.arrayContaining([accountAction.actionId]),
    );
    const payload = createLinked.payload as SyncPersonCreateLinkedPayload;
    expect(payload.person.id).toBe(person.id);
    expect(payload.personAccount).toMatchObject({
      workplaceId: wp,
      personId: person.id,
      accountId: account.id,
      deletedAt: null,
    });
    expect(payload.account).toBeUndefined();
    expect(createLinked.auditEvents).toHaveLength(2);
    expect(createLinked.auditEvents.every(event => event.entityType === 'person')).toBe(true);
    expect(createLinked.auditEvents.some(event => event.changes.includes('linkedAccountId'))).toBe(
      true,
    );
  });

  it('enqueues a single person.create_linked with the new account in createPersonWithReceivable', async () => {
    const { person, account } = await createPersonWithReceivable(wp, {
      name: 'Grace',
      currencyCode: 'USD',
    });

    const actions = await syncOutboxRepository.listActions(wp);
    expect(actions.map(a => a.kind)).toEqual(['person.create_linked']);
    const createLinked = actions[0];
    expect(createLinked.aggregateKeys).toEqual([
      formatSyncAggregateKey('person', person.id),
      expect.stringMatching(/^person_account:/),
      formatSyncAggregateKey('account', account.id),
    ]);
    expect(createLinked.dependencies).toEqual([]);
    const payload = createLinked.payload as SyncPersonCreateLinkedPayload;
    expect(payload.person.id).toBe(person.id);
    expect(payload.personAccount.accountId).toBe(account.id);
    expect(payload.account).toMatchObject({
      id: account.id,
      workplaceId: wp,
      name: account.name,
      deletedAt: null,
    });
    expect(createLinked.auditEvents.some(event => event.entityType === 'person')).toBe(true);
    expect(createLinked.auditEvents.some(event => event.entityType === 'account')).toBe(true);
    expect(createLinked.auditEvents.some(event => event.changes.includes('linkedAccountId'))).toBe(
      true,
    );
  });

  it('enqueues account.upsert then person_account.link in ensurePersonAccount only when creating', async () => {
    const person = await createPerson(wp, { name: 'Linus' });
    const first = await ensurePersonAccount(wp, person.id, 'payable', 'EUR');
    const second = await ensurePersonAccount(wp, person.id, 'payable', 'EUR');
    expect(second.id).toBe(first.id);

    const actions = await syncOutboxRepository.listActions(wp);
    expect(actions.map(a => a.kind)).toEqual([
      'person.upsert',
      'account.upsert',
      'person_account.link',
    ]);
    expect(actions[2].prerequisiteActionIds).toEqual(
      expect.arrayContaining([actions[0].actionId, actions[1].actionId]),
    );
    expect(actions[2].auditEvents).toHaveLength(1);
    expect(actions[2].auditEvents[0].changes).toContain('linkedAccountId');
  });

  it('routes unlink audit logs to person_account.unlink and chains subsequent account.delete', async () => {
    const account = await accountWriteRepository.create({
      workplaceId: wp,
      name: 'Shared Receivable',
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.RECEIVABLE,
      currencyCode: 'INR',
    });
    const person = await createPerson(wp, { name: 'Alan' });
    const link = await linkExistingAccount(wp, person.id, account.id);
    await unlinkExistingAccount(wp, person.id, account.id);
    await accountWriteRepository.delete(wp, account);

    const actions = await syncOutboxRepository.listActions(wp);
    expect(actions.map(a => a.kind)).toEqual([
      'account.upsert',
      'person.upsert',
      'person_account.link',
      'person_account.unlink',
      'account.delete',
    ]);

    const linkAction = actions.find(action => action.kind === 'person_account.link')!;
    expect(linkAction.auditEvents).toHaveLength(1);
    expect(linkAction.auditEvents[0].changes).toContain('linkedAccountId');

    const unlinkAction = actions.find(action => action.kind === 'person_account.unlink')!;
    const deleteAction = actions.find(action => action.kind === 'account.delete')!;
    expect(unlinkAction.primaryAggregateKey).toBe(
      formatSyncAggregateKey('person_account', link.id),
    );
    expect(unlinkAction.dependencies).toEqual([
      formatSyncAggregateKey('person', person.id),
      formatSyncAggregateKey('account', account.id),
    ]);
    const unlinkPayload = unlinkAction.payload as SyncPersonAccountUnlinkPayload;
    expect(unlinkPayload.personAccount.id).toBe(link.id);
    expect(typeof unlinkPayload.personAccount.deletedAt).toBe('number');
    expect(unlinkAction.auditEvents).toHaveLength(1);
    expect(unlinkAction.auditEvents[0].entityType).toBe('person');
    expect(unlinkAction.auditEvents[0].changes).toContain(account.id);

    expect(deleteAction.prerequisiteActionIds).toContain(unlinkAction.actionId);
  });

  it('splits person profile audit logs and unlink audit logs when both occur in one session', async () => {
    const account = await accountWriteRepository.create({
      workplaceId: wp,
      name: 'Split Audit Receivable',
      accountType: AccountType.ASSET,
      accountSubtype: AccountSubtype.RECEIVABLE,
      currencyCode: 'INR',
    });
    const person = await createPerson(wp, { name: 'Katherine', initialAccountId: account.id });

    await runAccountingWriteSession(async session => {
      await personWriteRepository.updatePersonInSession(session, wp, person.id, {
        name: 'Katherine Johnson',
      });
      await personWriteRepository.unlinkAccountInSession(session, wp, person.id, account.id);
    });

    const actions = await syncOutboxRepository.listActions(wp);
    const updateAction = actions.find(
      action =>
        action.kind === 'person.upsert' &&
        (action.payload as SyncPersonUpsertPayload).person.name === 'Katherine Johnson',
    )!;
    const unlinkAction = actions.find(action => action.kind === 'person_account.unlink')!;

    expect(updateAction.kind).toBe('person.upsert');
    expect(unlinkAction.kind).toBe('person_account.unlink');
    expect(updateAction.auditEvents).toHaveLength(1);
    expect(updateAction.auditEvents[0].changes).not.toContain('unlinkedAccountId');
    expect(unlinkAction.auditEvents).toHaveLength(1);
    expect(unlinkAction.auditEvents[0].changes).toContain('unlinkedAccountId');
  });
});
