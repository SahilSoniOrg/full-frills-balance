import type { SyncAccountPayload } from '@/src/services/sync/accountSyncPayload';
import type { IconName } from '@/src/types/domainIcons';
import type { AccountId, PersonAccountId, PersonId, WorkplaceId } from '@/src/types/ids';

export interface SyncPersonPayload {
  id: PersonId;
  workplaceId: WorkplaceId;
  name: string;
  notes: string | null;
  icon: IconName | null;
  color: string | null;
  defaultCurrencyCode: string | null;
  paymentHandle: string | null;
  phone: string | null;
  email: string | null;
  isPinned: boolean | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncPersonAccountPayload {
  id: PersonAccountId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  accountId: AccountId;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncPersonUpsertPayload {
  person: SyncPersonPayload;
}

export interface SyncPersonCreateLinkedPayload {
  person: SyncPersonPayload;
  personAccount: SyncPersonAccountPayload;
  account?: SyncAccountPayload;
}

export interface SyncPersonAccountLinkPayload {
  personAccount: SyncPersonAccountPayload;
}

export interface SyncPersonAccountUnlinkPayload {
  personAccount: SyncPersonAccountPayload;
}

export interface PersonRecordSource {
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

export interface PersonAccountRecordSource {
  id: PersonAccountId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  accountId: AccountId;
  createdAt: Date | number;
  updatedAt: Date | number;
  deletedAt?: Date | number | null;
}

function toEpochMs(value: Date | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'number' ? value : value.getTime();
}

function requiredEpochMs(value: Date | number | null | undefined, fallback: number): number {
  return toEpochMs(value) ?? fallback;
}

/** Serializes a Person row using only Phase 1 sync allowlisted fields. */
export function serializeSyncPerson(
  person: PersonRecordSource,
  fallbackNow = Date.now(),
): SyncPersonPayload {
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
    createdAt: requiredEpochMs(person.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(person.updatedAt, fallbackNow),
    deletedAt: toEpochMs(person.deletedAt),
  };
}

/** Serializes a PersonAccount row using only Phase 1 sync allowlisted fields. */
export function serializeSyncPersonAccount(
  link: PersonAccountRecordSource,
  fallbackNow = Date.now(),
): SyncPersonAccountPayload {
  return {
    id: link.id,
    workplaceId: link.workplaceId,
    personId: link.personId,
    accountId: link.accountId,
    createdAt: requiredEpochMs(link.createdAt, fallbackNow),
    updatedAt: requiredEpochMs(link.updatedAt, fallbackNow),
    deletedAt: toEpochMs(link.deletedAt),
  };
}
