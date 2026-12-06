import type { SyncPersonPayload, SyncPersonAccountPayload } from '@/src/domain/sync/rows';
import { requiredEpochMs, toEpochMs } from '@/src/services/sync/payloadUtils';
import type { IconName } from '@/src/types/domainIcons';
import type { AccountId, PersonAccountId, PersonId, WorkplaceId } from '@/src/types/ids';
export type { SyncPersonPayload, SyncPersonAccountPayload } from '@/src/domain/sync/rows';

interface PersonRecordSource {
  id: PersonId;
  workplaceId: WorkplaceId;
  name: string;
  notes?: string | null;
  icon?: IconName | null;
  color?: string | null;
  defaultCurrencyCode?: string | null;
  paymentHandle?: string | null;
  phone?: string | null;
  email?: string | null;
  isPinned?: boolean | null;
  archivedAt?: Date | number | null;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

interface PersonAccountRecordSource {
  id: PersonAccountId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  accountId: AccountId;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

/** Serializes a Person row using only Phase 1 sync allowlisted fields. */
export function serializeSyncPerson(person: PersonRecordSource): SyncPersonPayload {
  return {
    id: person.id,
    workplaceId: person.workplaceId,
    name: person.name,
    notes: person.notes ?? null,
    icon: person.icon ?? null,
    color: person.color ?? null,
    defaultCurrencyCode: person.defaultCurrencyCode ?? null,
    paymentHandle: person.paymentHandle ?? null,
    phone: person.phone ?? null,
    email: person.email ?? null,
    isPinned: person.isPinned ?? null,
    archivedAt: toEpochMs(person.archivedAt),
    createdAt: requiredEpochMs(person.createdAt, 'person.createdAt'),
    updatedAt: requiredEpochMs(person.updatedAt, 'person.updatedAt'),
    deletedAt: toEpochMs(person.deletedAt),
  };
}

/** Serializes a PersonAccount row using only Phase 1 sync allowlisted fields. */
export function serializeSyncPersonAccount(
  link: PersonAccountRecordSource,
): SyncPersonAccountPayload {
  return {
    id: link.id,
    workplaceId: link.workplaceId,
    personId: link.personId,
    accountId: link.accountId,
    createdAt: requiredEpochMs(link.createdAt, 'personAccount.createdAt'),
    updatedAt: requiredEpochMs(link.updatedAt, 'personAccount.updatedAt'),
    deletedAt: toEpochMs(link.deletedAt),
  };
}
