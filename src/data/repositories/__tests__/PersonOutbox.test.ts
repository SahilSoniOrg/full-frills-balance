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
import { formatRecordKey } from '@/src/domain/sync/keys';
import type {
  SyncAuditLogPayload,
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/domain/sync/records';
import type { SyncOutboxActionRecord } from '@/src/domain/sync/outboxState';
import { linkWorkplaceToCloud } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import type { WorkplaceId } from '@/src/types/ids';

const wp = 'wp-people-outbox' as WorkplaceId;

function payloadFor<T>(action: SyncOutboxActionRecord, prefix: string): T | undefined {
  const write = action.writes.find(item => item.recordKey.startsWith(prefix) && !item.deleted);
  return write?.payload as T | undefined;
}

function personPayload(action: SyncOutboxActionRecord) {
  return payloadFor<SyncPersonPayload>(action, 'person:');
}

function linkPayload(action: SyncOutboxActionRecord) {
  return action.writes
    .filter(write => write.recordKey.startsWith('person_account:'))
    .map(write => write.payload as SyncPersonAccountPayload);
}

function auditPayloads(action: SyncOutboxActionRecord): SyncAuditLogPayload[] {
  return action.writes
    .filter(write => write.recordKey.startsWith('audit_log:') && write.payload)
    .map(write => write.payload as SyncAuditLogPayload);
}

describe('Person and PersonAccount sync outbox', () => {
  beforeEach(async () => {
    await resetDatabase();
    await linkWorkplaceToCloud(wp);
  });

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

    const personKey = formatRecordKey('person', person.id);
    for (const action of actions) {
      expect(
        action.writes
          .filter(write => !write.recordKey.startsWith('audit_log:'))
          .map(write => write.recordKey),
      ).toEqual([personKey]);
      const audits = auditPayloads(action);
      expect(audits).toHaveLength(1);
      expect(audits[0]?.entityType).toBe('person');
      expect(audits[0]?.entityId).toBe(person.id);
    }

    expect(personPayload(actions[0]!)).toEqual({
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
    expect(personPayload(actions[1]!)?.name).toBe('Ada Lovelace');
    expect(personPayload(actions[1]!)?.notes).toBeNull();
    expect(typeof personPayload(actions[2]!)?.archivedAt).toBe('number');
    expect(personPayload(actions[3]!)?.archivedAt).toBeNull();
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
    const createLinked = actions[1]!;
    expect(createLinked.writes.map(write => write.recordKey)).toEqual(
      expect.arrayContaining([
        formatRecordKey('person', person.id),
        expect.stringMatching(/^person_account:/),
      ]),
    );
    expect(personPayload(createLinked)?.id).toBe(person.id);
    expect(linkPayload(createLinked)[0]).toMatchObject({
      workplaceId: wp,
      personId: person.id,
      accountId: account.id,
      deletedAt: null,
    });
    expect(createLinked.writes.some(write => write.recordKey.startsWith('account:'))).toBe(false);
    const createLinkedAudits = auditPayloads(createLinked);
    expect(createLinkedAudits).toHaveLength(2);
    expect(createLinkedAudits.every(event => event.entityType === 'person')).toBe(true);
    expect(createLinkedAudits.some(event => event.changes.includes('linkedAccountId'))).toBe(true);
  });

  it('enqueues a single person.create_linked with the new account in createPersonWithReceivable', async () => {
    const { person, account } = await createPersonWithReceivable(wp, {
      name: 'Grace',
      currencyCode: 'USD',
    });

    const actions = await syncOutboxRepository.listActions(wp);
    const createLinked = actions[0]!;
    const link = linkPayload(createLinked)[0];
    expect(
      new Set(
        createLinked.writes
          .filter(write => !write.recordKey.startsWith('audit_log:'))
          .map(write => write.recordKey),
      ),
    ).toEqual(
      new Set([
        formatRecordKey('person', person.id),
        formatRecordKey('account', account.id),
        formatRecordKey('person_account', link?.id ?? ''),
      ]),
    );
    expect(personPayload(createLinked)?.id).toBe(person.id);
    expect(link?.accountId).toBe(account.id);
    expect(
      createLinked.writes.find(write => write.recordKey === formatRecordKey('account', account.id))
        ?.payload,
    ).toMatchObject({ id: account.id, workplaceId: wp, name: account.name, deletedAt: null });
    const audits = auditPayloads(createLinked);
    expect(audits.some(event => event.entityType === 'person')).toBe(true);
    expect(audits.some(event => event.entityType === 'account')).toBe(true);
    expect(audits.some(event => event.changes.includes('linkedAccountId'))).toBe(true);
  });

  it('enqueues account.upsert then person_account.link in ensurePersonAccount only when creating', async () => {
    const person = await createPerson(wp, { name: 'Linus' });
    const first = await ensurePersonAccount(wp, person.id, 'payable', 'EUR');
    const second = await ensurePersonAccount(wp, person.id, 'payable', 'EUR');
    expect(second.id).toBe(first.id);

    const actions = await syncOutboxRepository.listActions(wp);
    expect(actions).toHaveLength(2);
    expect(
      auditPayloads(actions[1]!).some(event => event.changes.includes('linkedAccountId')),
    ).toBe(true);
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
      linkPayload(action).some(row => row.deletedAt === null),
    )!;
    const linkAudits = auditPayloads(linkAction);
    expect(linkAudits).toHaveLength(1);
    expect(linkAudits[0]?.changes).toContain('linkedAccountId');

    const unlinkAction = actions.find(action =>
      linkPayload(action).some(row => row.deletedAt !== null),
    )!;
    expect(unlinkAction.writes.some(write => write.recordKey === formatRecordKey('person_account', link.id))).toBe(true);
    expect(linkPayload(unlinkAction)[0]?.id).toBe(link.id);
    expect(typeof linkPayload(unlinkAction)[0]?.deletedAt).toBe('number');
    const unlinkAudits = auditPayloads(unlinkAction);
    expect(unlinkAudits).toHaveLength(1);
    expect(unlinkAudits[0]?.entityType).toBe('person');
    expect(unlinkAudits[0]?.changes).toContain(account.id);
  });

  it('bundles person profile and unlink writes with both audit logs when both occur in one session', async () => {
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
    const combinedAction = actions.find(
      action => personPayload(action)?.name === 'Katherine Johnson',
    )!;

    expect(combinedAction).toBeDefined();
    expect(linkPayload(combinedAction).some(row => row.deletedAt !== null)).toBe(true);
    const combinedAudits = auditPayloads(combinedAction);
    expect(combinedAudits).toHaveLength(2);
    expect(combinedAudits.some(event => !event.changes.includes('unlinkedAccountId'))).toBe(true);
    expect(combinedAudits.some(event => event.changes.includes('unlinkedAccountId'))).toBe(true);
  });
});
