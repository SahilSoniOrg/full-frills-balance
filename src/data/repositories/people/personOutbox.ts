import Account from '@/src/data/models/Account';
import AuditLog from '@/src/data/models/AuditLog';
import Person from '@/src/data/models/Person';
import PersonAccount from '@/src/data/models/PersonAccount';
import {
  type EnqueueSyncOutboxActionInput,
  type SyncOutboxWorkplaceContext,
} from '@/src/data/repositories/SyncOutboxRepository';
import { prepareOutboxBatchesByWorkplaceSync } from '@/src/data/repositories/syncOutboxBatch';
import { serializeSyncAccount } from '@/src/services/sync/accountSyncPayload';
import { serializeSyncAuditEvent } from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import {
  serializeSyncPerson,
  serializeSyncPersonAccount,
  type SyncPersonAccountLinkPayload,
  type SyncPersonAccountUnlinkPayload,
  type SyncPersonCreateLinkedPayload,
  type SyncPersonUpsertPayload,
} from '@/src/services/sync/personSyncPayload';
import { AuditAction } from '@/src/types/enums';
import type { AccountId, PersonAccountId, PersonId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export type PersonSyncIntent =
  | {
      kind: 'person.upsert';
      workplaceId: WorkplaceId;
      personId: PersonId;
    }
  | {
      kind: 'person.create_linked';
      workplaceId: WorkplaceId;
      personId: PersonId;
      personAccountId: PersonAccountId;
    }
  | {
      kind: 'person_account.link';
      workplaceId: WorkplaceId;
      personAccountId: PersonAccountId;
    }
  | {
      kind: 'person_account.unlink';
      workplaceId: WorkplaceId;
      personAccountId: PersonAccountId;
    };

interface WorkplaceStagedPersonModels {
  peopleById: Map<PersonId, Person>;
  personAccountsById: Map<PersonAccountId, PersonAccount>;
  accountsById: Map<AccountId, Account>;
  auditLogsByPersonId: Map<PersonId, AuditLog[]>;
  auditLogsByAccountId: Map<AccountId, AuditLog[]>;
  linkAuditLogsByKey: Map<string, AuditLog[]>;
  unlinkAuditLogsByKey: Map<string, AuditLog[]>;
}

function emptyWorkplaceModels(): WorkplaceStagedPersonModels {
  return {
    peopleById: new Map(),
    personAccountsById: new Map(),
    accountsById: new Map(),
    auditLogsByPersonId: new Map(),
    auditLogsByAccountId: new Map(),
    linkAuditLogsByKey: new Map(),
    unlinkAuditLogsByKey: new Map(),
  };
}

function appendToMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPreparedCreate(model: Model | undefined): boolean {
  return model?._preparedState === 'create';
}

function excludeSelfKeys(
  dependencies: readonly SyncAggregateKey[],
  ownKeys: readonly SyncAggregateKey[],
): SyncAggregateKey[] {
  const own = new Set(ownKeys);
  return [...new Set(dependencies)].filter(key => !own.has(key));
}

function personAccountAuditKey(personId: PersonId, accountId: AccountId): string {
  return `${personId}:${accountId}`;
}

function extractAccountIdFromChanges(
  changesJson: string,
  field: 'linkedAccountId' | 'unlinkedAccountId',
): AccountId | null {
  try {
    const parsed: unknown = JSON.parse(changesJson);
    if (!isRecord(parsed)) return null;
    for (const candidate of [parsed, parsed.details, parsed.after, parsed.changes]) {
      if (isRecord(candidate) && typeof candidate[field] === 'string') {
        return candidate[field] as AccountId;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function collectModelsByWorkplace(
  operations: readonly Model[],
): Map<WorkplaceId, WorkplaceStagedPersonModels> {
  const byWorkplace = new Map<WorkplaceId, WorkplaceStagedPersonModels>();
  const ensure = (workplaceId: WorkplaceId): WorkplaceStagedPersonModels => {
    let bucket = byWorkplace.get(workplaceId);
    if (!bucket) {
      bucket = emptyWorkplaceModels();
      byWorkplace.set(workplaceId, bucket);
    }
    return bucket;
  };

  for (const model of operations) {
    if (model instanceof Person) {
      ensure(model.workplaceId).peopleById.set(model.id, model);
    } else if (model instanceof PersonAccount) {
      ensure(model.workplaceId).personAccountsById.set(model.id, model);
    } else if (model instanceof Account) {
      ensure(model.workplaceId).accountsById.set(model.id, model);
    } else if (model instanceof AuditLog && model.entityType === 'account') {
      appendToMapArray(
        ensure(model.workplaceId).auditLogsByAccountId,
        model.entityId as AccountId,
        model,
      );
    } else if (model instanceof AuditLog && model.entityType === 'person') {
      const bucket = ensure(model.workplaceId);
      const personId = model.entityId as PersonId;
      const unlinkedAccountId = extractAccountIdFromChanges(model.changes, 'unlinkedAccountId');
      const linkedAccountId = extractAccountIdFromChanges(model.changes, 'linkedAccountId');
      if (unlinkedAccountId) {
        appendToMapArray(
          bucket.unlinkAuditLogsByKey,
          personAccountAuditKey(personId, unlinkedAccountId),
          model,
        );
      } else if (linkedAccountId) {
        appendToMapArray(
          bucket.linkAuditLogsByKey,
          personAccountAuditKey(personId, linkedAccountId),
          model,
        );
      } else {
        appendToMapArray(bucket.auditLogsByPersonId, personId, model);
      }
    }
  }

  return byWorkplace;
}

function hasPersonRelevantModels(bucket: WorkplaceStagedPersonModels): boolean {
  return bucket.peopleById.size > 0 || bucket.personAccountsById.size > 0;
}

function isNewPerson(bucket: WorkplaceStagedPersonModels, personId: PersonId): boolean {
  if (isPreparedCreate(bucket.peopleById.get(personId))) return true;
  return (bucket.auditLogsByPersonId.get(personId) ?? []).some(
    log => log.action === AuditAction.CREATE,
  );
}

function isNewAccount(bucket: WorkplaceStagedPersonModels, accountId: AccountId): boolean {
  if (isPreparedCreate(bucket.accountsById.get(accountId))) return true;
  return (bucket.auditLogsByAccountId.get(accountId) ?? []).some(
    log => log.action === AuditAction.CREATE,
  );
}

function normalizeIntents(
  rawIntents: readonly PersonSyncIntent[],
  bucket: WorkplaceStagedPersonModels,
): PersonSyncIntent[] {
  const personUpserts = new Map<PersonId, Extract<PersonSyncIntent, { kind: 'person.upsert' }>>();
  const linkActions = new Map<
    PersonAccountId,
    Extract<PersonSyncIntent, { kind: 'person_account.link' | 'person_account.unlink' }>
  >();

  for (const intent of rawIntents) {
    if (intent.kind === 'person.create_linked') {
      if (
        !bucket.peopleById.has(intent.personId) ||
        !bucket.personAccountsById.has(intent.personAccountId)
      ) {
        continue;
      }
      personUpserts.set(intent.personId, {
        kind: 'person.upsert',
        workplaceId: intent.workplaceId,
        personId: intent.personId,
      });
      linkActions.set(intent.personAccountId, {
        kind: 'person_account.link',
        workplaceId: intent.workplaceId,
        personAccountId: intent.personAccountId,
      });
      continue;
    }
    if (intent.kind === 'person.upsert') {
      if (!bucket.peopleById.has(intent.personId)) continue;
      personUpserts.set(intent.personId, intent);
    } else {
      const staged = bucket.personAccountsById.get(intent.personAccountId);
      if (!staged) continue;
      const resolvedKind =
        intent.kind === 'person_account.unlink' || staged.deletedAt != null
          ? 'person_account.unlink'
          : 'person_account.link';
      linkActions.set(intent.personAccountId, {
        kind: resolvedKind,
        workplaceId: intent.workplaceId,
        personAccountId: intent.personAccountId,
      });
    }
  }

  for (const [personId, person] of bucket.peopleById) {
    if (!personUpserts.has(personId)) {
      personUpserts.set(personId, {
        kind: 'person.upsert',
        workplaceId: person.workplaceId,
        personId,
      });
    }
  }

  for (const [personAccountId, link] of bucket.personAccountsById) {
    if (!linkActions.has(personAccountId)) {
      linkActions.set(personAccountId, {
        kind: link.deletedAt != null ? 'person_account.unlink' : 'person_account.link',
        workplaceId: link.workplaceId,
        personAccountId,
      });
    }
  }

  const createLinked: Extract<PersonSyncIntent, { kind: 'person.create_linked' }>[] = [];
  const claimedPersonIds = new Set<PersonId>();
  const claimedLinkIds = new Set<PersonAccountId>();

  for (const [personId, upsert] of personUpserts) {
    if (!isNewPerson(bucket, personId)) continue;
    const link = [...bucket.personAccountsById.values()].find(row => {
      if (row.personId !== personId || row.deletedAt != null) return false;
      const action = linkActions.get(row.id);
      return action?.kind === 'person_account.link';
    });
    if (!link) continue;
    createLinked.push({
      kind: 'person.create_linked',
      workplaceId: upsert.workplaceId,
      personId,
      personAccountId: link.id,
    });
    claimedPersonIds.add(personId);
    claimedLinkIds.add(link.id);
  }

  return [
    ...createLinked,
    ...[...personUpserts.values()].filter(intent => !claimedPersonIds.has(intent.personId)),
    ...[...linkActions.values()].filter(intent => !claimedLinkIds.has(intent.personAccountId)),
  ];
}

function sortAndSerializeAuditEvents(
  logs: readonly AuditLog[],
  now: number,
): SyncAuditEventPayload[] {
  return dedupeById(logs)
    .sort((left, right) => left.timestamp - right.timestamp || left.id.localeCompare(right.id))
    .map(log => serializeSyncAuditEvent(log, now));
}

function buildActionForIntent(params: {
  intent: PersonSyncIntent;
  bucket: WorkplaceStagedPersonModels;
  now: number;
}): { action: EnqueueSyncOutboxActionInput; claimedAccountId?: AccountId } | null {
  const { intent, bucket, now } = params;

  switch (intent.kind) {
    case 'person.upsert': {
      const person = bucket.peopleById.get(intent.personId);
      if (!person) return null;
      const payload: SyncPersonUpsertPayload = {
        person: serializeSyncPerson(person, now),
      };
      const primaryKey = formatSyncAggregateKey('person', person.id);
      return {
        action: {
          workplaceId: intent.workplaceId,
          kind: 'person.upsert',
          primaryAggregateKey: primaryKey,
          aggregateKeys: [primaryKey],
          dependencies: [],
          payload,
          auditEvents: sortAndSerializeAuditEvents(
            bucket.auditLogsByPersonId.get(person.id) ?? [],
            now,
          ),
          clientEditedAt: now,
        },
      };
    }

    case 'person.create_linked': {
      const person = bucket.peopleById.get(intent.personId);
      const link = bucket.personAccountsById.get(intent.personAccountId);
      if (!person || !link) return null;
      const createdAccount = isNewAccount(bucket, link.accountId)
        ? bucket.accountsById.get(link.accountId)
        : undefined;
      const payload: SyncPersonCreateLinkedPayload = {
        person: serializeSyncPerson(person, now),
        personAccount: serializeSyncPersonAccount(link, now),
        ...(createdAccount ? { account: serializeSyncAccount(createdAccount, now) } : {}),
      };
      const personKey = formatSyncAggregateKey('person', person.id);
      const linkKey = formatSyncAggregateKey('person_account', link.id);
      const accountKey = formatSyncAggregateKey('account', link.accountId);
      const aggregateKeys: SyncAggregateKey[] = createdAccount
        ? [personKey, linkKey, accountKey]
        : [personKey, linkKey];
      const dependencies = excludeSelfKeys(
        [
          accountKey,
          ...(createdAccount?.parentAccountId
            ? [formatSyncAggregateKey('account', createdAccount.parentAccountId)]
            : []),
        ],
        aggregateKeys,
      );
      const auditLogs = [
        ...(bucket.auditLogsByPersonId.get(person.id) ?? []),
        ...(bucket.linkAuditLogsByKey.get(personAccountAuditKey(link.personId, link.accountId)) ??
          []),
        ...(createdAccount ? (bucket.auditLogsByAccountId.get(link.accountId) ?? []) : []),
      ];
      return {
        action: {
          workplaceId: intent.workplaceId,
          kind: 'person.create_linked',
          primaryAggregateKey: personKey,
          aggregateKeys,
          dependencies,
          payload,
          auditEvents: sortAndSerializeAuditEvents(auditLogs, now),
          clientEditedAt: now,
        },
        claimedAccountId: createdAccount?.id,
      };
    }

    case 'person_account.link':
    case 'person_account.unlink': {
      const link = bucket.personAccountsById.get(intent.personAccountId);
      if (!link) return null;
      const payload: SyncPersonAccountLinkPayload | SyncPersonAccountUnlinkPayload = {
        personAccount: serializeSyncPersonAccount(link, now),
      };
      const primaryKey = formatSyncAggregateKey('person_account', link.id);
      const dependencies: SyncAggregateKey[] = [
        formatSyncAggregateKey('person', link.personId),
        formatSyncAggregateKey('account', link.accountId),
      ];
      const auditLogs =
        intent.kind === 'person_account.unlink'
          ? (bucket.unlinkAuditLogsByKey.get(
              personAccountAuditKey(link.personId, link.accountId),
            ) ?? [])
          : (bucket.linkAuditLogsByKey.get(personAccountAuditKey(link.personId, link.accountId)) ??
            []);
      return {
        action: {
          workplaceId: intent.workplaceId,
          kind: intent.kind,
          primaryAggregateKey: primaryKey,
          aggregateKeys: [primaryKey],
          dependencies,
          payload,
          auditEvents: sortAndSerializeAuditEvents(auditLogs, now),
          clientEditedAt: now,
        },
      };
    }
  }
}

export function buildPersonOutboxInputsByWorkplaceSync(params: {
  intents: readonly PersonSyncIntent[];
  operations: readonly Model[];
  clientEditedAt?: number;
}): {
  inputsByWorkplace: Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>;
  claimedAccountIds: Set<AccountId>;
} {
  const { intents, operations, clientEditedAt } = params;
  const modelsByWorkplace = collectModelsByWorkplace(operations);
  const claimedAccountIds = new Set<AccountId>();

  const intentsByWorkplace = new Map<WorkplaceId, PersonSyncIntent[]>();
  for (const intent of intents) {
    appendToMapArray(intentsByWorkplace, intent.workplaceId, intent);
  }
  for (const [workplaceId, bucket] of modelsByWorkplace) {
    if (!intentsByWorkplace.has(workplaceId) && hasPersonRelevantModels(bucket)) {
      intentsByWorkplace.set(workplaceId, []);
    }
  }
  if (intentsByWorkplace.size === 0) {
    return { inputsByWorkplace: new Map(), claimedAccountIds };
  }

  const now = clientEditedAt ?? Date.now();
  const inputsByWorkplace = new Map<WorkplaceId, EnqueueSyncOutboxActionInput[]>();

  for (const [workplaceId, rawIntents] of intentsByWorkplace) {
    const bucket = modelsByWorkplace.get(workplaceId) ?? emptyWorkplaceModels();
    const resolvedIntents = normalizeIntents(rawIntents, bucket);
    if (resolvedIntents.length === 0) continue;

    const inputs: EnqueueSyncOutboxActionInput[] = [];
    for (const intent of resolvedIntents) {
      const built = buildActionForIntent({ intent, bucket, now });
      if (!built) continue;
      inputs.push(built.action);
      if (built.claimedAccountId) claimedAccountIds.add(built.claimedAccountId);
    }
    if (inputs.length > 0) {
      inputsByWorkplace.set(workplaceId, inputs);
    }
  }

  return { inputsByWorkplace, claimedAccountIds };
}

export function preparePersonOutboxOperationsSync(params: {
  intents: readonly PersonSyncIntent[];
  operations: readonly Model[];
  outboxContextByWorkplace: ReadonlyMap<WorkplaceId, SyncOutboxWorkplaceContext>;
  clientEditedAt?: number;
}): Model[] {
  const { inputsByWorkplace } = buildPersonOutboxInputsByWorkplaceSync(params);
  return prepareOutboxBatchesByWorkplaceSync(inputsByWorkplace, params.outboxContextByWorkplace);
}
