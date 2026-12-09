import type { SyncRecordEntityType } from './keys';

export const SYNC_CONFLICT_ENTITY_CAPABILITIES = {
  workplace: false,
  workplace_settings: false,
  audit_log: false,
  account: true,
  account_matcher: true,
  budget: true,
  planned_payment: true,
  journal: true,
  person: true,
  person_account: true,
  open_item: true,
  settlement_allocation: true,
} as const satisfies Record<SyncRecordEntityType, boolean>;

export type SyncConflictEntityType = {
  [K in keyof typeof SYNC_CONFLICT_ENTITY_CAPABILITIES]: (typeof SYNC_CONFLICT_ENTITY_CAPABILITIES)[K] extends true
    ? K
    : never;
}[keyof typeof SYNC_CONFLICT_ENTITY_CAPABILITIES];

export function isConflictEligibleEntityType(
  entityType: string,
): entityType is SyncConflictEntityType {
  return (
    Object.hasOwn(SYNC_CONFLICT_ENTITY_CAPABILITIES, entityType) &&
    SYNC_CONFLICT_ENTITY_CAPABILITIES[entityType as SyncRecordEntityType] === true
  );
}
