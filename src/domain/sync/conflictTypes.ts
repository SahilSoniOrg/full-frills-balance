import type { SyncRecordEntityType } from './keys';

export const SYNC_CONFLICT_ENTITY_CAPABILITIES = {
  workplace: false,
  workplace_settings: false,
  account: true,
  account_matcher: true,
  budget: true,
  planned_payment: true,
  journal: true,
  person: true,
  person_account: true,
  open_item: true,
  settlement_allocation: true,
  inbox_record: false,
} as const satisfies Record<SyncRecordEntityType, boolean>;

export type SyncConflictEntityType = keyof typeof SYNC_CONFLICT_ENTITY_CAPABILITIES;

export function isConflictEligibleEntityType(
  entityType: string,
): entityType is SyncConflictEntityType {
  return Object.hasOwn(SYNC_CONFLICT_ENTITY_CAPABILITIES, entityType);
}
