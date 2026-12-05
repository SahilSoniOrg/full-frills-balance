export const SYNC_CONFLICT_ENTITY_TYPES = [
  'workplace',
  'workplace_settings',
  'account',
  'account_matcher',
  'budget',
  'planned_payment',
  'journal',
  'person',
  'person_account',
  'inbox_record',
] as const;

export type SyncConflictEntityType = (typeof SYNC_CONFLICT_ENTITY_TYPES)[number];

export const SYNC_CONFLICT_ENTITY_CAPABILITIES: Record<
  SyncConflictEntityType,
  { supportsDeletionReinstatement: boolean }
> = {
  workplace: { supportsDeletionReinstatement: false },
  workplace_settings: { supportsDeletionReinstatement: false },
  account: { supportsDeletionReinstatement: true },
  account_matcher: { supportsDeletionReinstatement: true },
  budget: { supportsDeletionReinstatement: true },
  planned_payment: { supportsDeletionReinstatement: true },
  journal: { supportsDeletionReinstatement: true },
  person: { supportsDeletionReinstatement: true },
  person_account: { supportsDeletionReinstatement: true },
  inbox_record: { supportsDeletionReinstatement: false },
};

const CONFLICT_ENTITY_SET = new Set<string>(SYNC_CONFLICT_ENTITY_TYPES);

export class SyncConflictError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = 'SyncConflictError';
  }
}

export class SyncConflictNotFoundError extends SyncConflictError {
  constructor(conflictId: string) {
    super(`Sync conflict not found: ${conflictId}`, 'CONFLICT_NOT_FOUND');
    this.name = 'SyncConflictNotFoundError';
  }
}

export class SyncConflictAlreadyResolvedError extends SyncConflictError {
  constructor(conflictId: string, status: string) {
    super(`Sync conflict ${conflictId} is already closed (${status})`, 'CONFLICT_ALREADY_RESOLVED');
    this.name = 'SyncConflictAlreadyResolvedError';
  }
}

export class SyncConflictInvariantError extends SyncConflictError {
  constructor(message: string) {
    super(message, 'CONFLICT_INVARIANT_VIOLATION');
    this.name = 'SyncConflictInvariantError';
  }
}

export function isConflictEligibleEntityType(
  entityType: string,
): entityType is SyncConflictEntityType {
  return CONFLICT_ENTITY_SET.has(entityType);
}

export function assertConflictEligible(
  entityType: string,
  actionKind?: string,
): SyncConflictEntityType {
  if (entityType === 'audit' || actionKind === 'audit.append') {
    throw new SyncConflictInvariantError('Audit logs are append-only and never enter Conflicts');
  }
  if (!isConflictEligibleEntityType(entityType)) {
    throw new SyncConflictInvariantError(`Unsupported conflict entity type: ${entityType}`);
  }
  return entityType;
}
