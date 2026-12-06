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

    const personKey = formatSyncAggregateKey('person', person.id);
    for (const action of actions) {
      expect(action.primaryAggregateKey).toBe(personKey);
      expect(action.aggregateKeys).toEqual([personKey]);
      expect(action.dependencies).toEqual([]);
      expect(action.auditEvents).toHaveLength(1);
      expect(action.auditEvents[0].entityType).toBe('person');
      expect(action.auditEvents[0].entityId).toBe(person.id);
    }

    const createPayload = actions[0].bundle.entities;
    expect(createPayload.people![0]).toEqual({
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
    expect('_status' in createPayload.people![0]).toBe(false);
    expect('_changed' in createPayload.people![0]).toBe(false);

    const updatePayload = actions[1].bundle.entities;
    expect(updatePayload.people![0].name).toBe('Ada Lovelace');
    expect(updatePayload.people![0].notes).toBeNull();

    const archivePayload = actions[2].bundle.entities;
    expect(typeof archivePayload.people![0].archivedAt).toBe('number');

    const unarchivePayload = actions[3].bundle.entities;
    expect(unarchivePayload.people![0].archivedAt).toBeNull();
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

    const [, createLinked] = actions;
    expect(createLinked.primaryAggregateKey).toBe(formatSyncAggregateKey('person', person.id));
    expect(createLinked.aggregateKeys).toEqual([
      formatSyncAggregateKey('person', person.id),
      expect.stringMatching(/^person_account:/),
    ]);
    expect(createLinked.dependencies).toEqual([formatSyncAggregateKey('account', account.id)]);

    const payload = createLinked.bundle.entities;
    expect(payload.people![0].id).toBe(person.id);
    expect(payload.personAccounts![0]).toMatchObject({
      workplaceId: wp,
      personId: person.id,
      accountId: account.id,
      deletedAt: null,
    });
    expect(payload.accounts?.[0]).toBeUndefined();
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

    const createLinked = actions[0];
    expect(new Set(createLinked.aggregateKeys)).toEqual(
      new Set([
        formatSyncAggregateKey('person', person.id),
        formatSyncAggregateKey('account', account.id),
        formatSyncAggregateKey(
          'person_account',
          createLinked.bundle.entities.personAccounts![0].id,
        ),
      ]),
    );
    expect(createLinked.dependencies).toEqual([]);
    const payload = createLinked.bundle.entities;
    expect(payload.people![0].id).toBe(person.id);
    expect(payload.personAccounts![0].accountId).toBe(account.id);
    expect(payload.accounts?.[0]).toMatchObject({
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

    expect(actions).toHaveLength(2);
    expect(actions[1].auditEvents.some(event => event.changes.includes('linkedAccountId'))).toBe(
      true,
    );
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

    const linkAction = actions.find(action =>
      action.bundle.entities.personAccounts?.some(row => row.deletedAt === null),
    )!;
    expect(linkAction.auditEvents).toHaveLength(1);
    expect(linkAction.auditEvents[0].changes).toContain('linkedAccountId');

    const unlinkAction = actions.find(action =>
      action.bundle.entities.personAccounts?.some(row => row.deletedAt !== null),
    )!;
    expect(unlinkAction.primaryAggregateKey).toBe(
      formatSyncAggregateKey('person_account', link.id),
    );
    expect(unlinkAction.dependencies).toEqual([
      formatSyncAggregateKey('person', person.id),
      formatSyncAggregateKey('account', account.id),
    ]);
    const unlinkPayload = unlinkAction.bundle.entities;
    expect(unlinkPayload.personAccounts![0].id).toBe(link.id);
    expect(typeof unlinkPayload.personAccounts![0].deletedAt).toBe('number');
    expect(unlinkAction.auditEvents).toHaveLength(1);
    expect(unlinkAction.auditEvents[0].entityType).toBe('person');
    expect(unlinkAction.auditEvents[0].changes).toContain(account.id);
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
      action => action.bundle.entities.people?.[0]?.name === 'Katherine Johnson',
    )!;
    const unlinkAction = actions.find(action =>
      action.bundle.entities.personAccounts?.some(row => row.deletedAt !== null),
    )!;

    expect(updateAction.auditEvents).toHaveLength(1);
    expect(updateAction.auditEvents[0].changes).not.toContain('unlinkedAccountId');
    expect(unlinkAction.auditEvents).toHaveLength(1);
    expect(unlinkAction.auditEvents[0].changes).toContain('unlinkedAccountId');
  });
});
