import type { Brand, WorkplaceId } from '@/src/types/ids';

export type CloudUserId = Brand<string, 'CloudUserId'>;
export type DeviceEnrollmentId = Brand<string, 'DeviceEnrollmentId'>;
export const SYNC_CONTRACT_VERSION = 'workplace-sync.v1';
export const SYNC_MIN_SUPPORTED_CLIENT_SCHEMA_VERSION = 42;
export const SYNC_CLIENT_SCHEMA_VERSION = 44;
export const CLOUD_WORKPLACE_DELETION_RETENTION_DAYS = 30;
export const CLOUD_WORKPLACE_DELETION_RETENTION_MS =
  CLOUD_WORKPLACE_DELETION_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/**
 * Server enforces exact expiry (blocking restore and sync at `deletion_expires_at <= now()`).
 * Physical cascade purge runs hourly via `pg_cron` (`15 * * * *`), bounding physical removal delay to <= 60 minutes.
 */
export const CLOUD_WORKPLACE_PURGE_MAX_DELAY_MINUTES = 60;

export function isUnsupportedSyncContractErrorMessage(message: string): boolean {
  return (
    message.includes('CONTRACT_VERSION_UNSUPPORTED') ||
    message.includes('CLIENT_SCHEMA_VERSION_UNSUPPORTED')
  );
}
export type DevicePlatform = 'ios' | 'android' | 'web' | 'unknown';
export interface CloudIdentity {
  userId: CloudUserId;
}
export interface DeviceEnrollment extends CloudIdentity {
  deviceId: DeviceEnrollmentId;
  installationKey: string;
  platform: DevicePlatform;
  enrolledAt: string;
  isNew: boolean;
}
export interface OwnedWorkplace {
  workplaceId: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  updatedAt: number;
  currentCheckpoint: number;
  publishedAt: number;
}
export interface OwnedWorkplacesResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaces: OwnedWorkplace[];
}
export interface WorkplaceAccessAuthorization {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  actingUserId: CloudUserId;
  originDeviceId: DeviceEnrollmentId;
  role: 'owner';
}
export interface SupabaseConfig {
  url: string;
  anonKey: string;
  appEnv: string;
}
export class SyncNotConfiguredError extends Error {}
export class SyncAuthRequiredError extends Error {}
export class SyncDeviceNotEnrolledError extends Error {}
export class SyncAccessDeniedError extends Error {}
export class SyncContractVersionUnsupportedError extends Error {}
export class SyncContractValidationError extends Error {}
export class SyncUploadGatedError extends Error {}
export class SyncDisclosureRequiredError extends Error {}
export class SyncWorkplaceAlreadyPublishedError extends Error {}
export class SyncWorkplaceAlreadyLocalError extends Error {}
export class SyncIncompleteSnapshotError extends Error {}
export class SyncWorkplaceDeletionPendingError extends Error {
  readonly deletionExpiresAt: number | null;
  constructor(message: string, deletionExpiresAt: number | null = null) {
    super(message);
    this.name = 'SyncWorkplaceDeletionPendingError';
    this.deletionExpiresAt = deletionExpiresAt;
  }
}
export class SyncWorkplaceDeletionExpiredError extends Error {
  readonly deletionExpiresAt: number | null;
  constructor(message: string, deletionExpiresAt: number | null = null) {
    super(message);
    this.name = 'SyncWorkplaceDeletionExpiredError';
    this.deletionExpiresAt = deletionExpiresAt;
  }
}

export function parseDeletionErrorTimestamp(message: string): number | null {
  const match = message.match(/WORKPLACE_DELETION_(?:PENDING|EXPIRED):(\d+)/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export type CloudWorkplaceLifecycleStatus =
  'active' | 'deletion_pending' | 'deletion_expired' | 'not_found';

export interface PendingDeletionWorkplace extends OwnedWorkplace {
  lifecycleStatus: 'deletion_pending' | 'deletion_expired';
  deletionRequestedAt: number;
  deletionExpiresAt: number;
  canRestore: boolean;
}

export interface PendingDeletionWorkplacesResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaces: PendingDeletionWorkplace[];
}

export interface RequestWorkplaceDeletionResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  lifecycleStatus: 'deletion_pending';
  deletionRequestedAt: number;
  deletionExpiresAt: number;
  alreadyPending: boolean;
}

export interface RestoreWorkplaceResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  lifecycleStatus: 'active';
  restored: boolean;
  alreadyActive: boolean;
}

export interface WorkplaceLifecycleStatusResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  lifecycleStatus: CloudWorkplaceLifecycleStatus;
  deletionRequestedAt: number | null;
  deletionExpiresAt: number | null;
  canRestore: boolean;
}

export interface SyncPublishWorkplaceResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  ownerUserId: CloudUserId;
  publishedByDeviceId: DeviceEnrollmentId;
  serverAcceptedAt: number;
  checkpoint: number;
  revisions: Record<string, number>;
  acceptedAuditIds: string[];
}

export interface SyncBeginPublishResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  sessionId: string;
  status: 'staging' | 'completed';
  workplaceId: WorkplaceId;
  result?: SyncPublishWorkplaceResponse;
}

export interface SyncUploadChunkResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  sessionId: string;
  status: 'staging' | 'completed';
  chunkIndex: number;
  recordCount: number;
}

export interface SyncDownloadAuditPageResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  checkpoint: number;
  auditLogs: unknown[];
  hasMoreAuditLogs: boolean;
  nextAuditCursor: string | null;
}

export interface SyncDownloadSnapshotResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  checkpoint: number;
  serverSnapshotAt: number;
  revisions: Record<string, number>;
  snapshot: unknown;
  hasMoreAuditLogs: boolean;
  nextAuditCursor: string | null;
}

function object(value: unknown, allowedKeys?: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new SyncContractValidationError('Invalid sync response');
  const record = value as Record<string, unknown>;
  if (allowedKeys) {
    const allowed = new Set(allowedKeys);
    for (const key of Object.keys(record)) {
      if (!allowed.has(key)) {
        throw new SyncContractValidationError(`Unexpected field "${key}" in sync response`);
      }
    }
  }
  return record;
}
function string(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0)
    throw new SyncContractValidationError('Invalid sync response');
  return value;
}
function uuid(value: unknown): string {
  const result = string(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result))
    throw new SyncContractValidationError('Invalid sync UUID');
  return result;
}
function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new SyncContractValidationError('Invalid sync response');
  return value;
}
export function parseCloudIdentityResponse(value: unknown): CloudIdentity {
  return { userId: uuid(object(value, ['userId']).userId) as CloudUserId };
}
export function parseDeviceEnrollmentResponse(value: unknown): DeviceEnrollment {
  const data = object(value, [
    'userId',
    'deviceId',
    'installationKey',
    'platform',
    'enrolledAt',
    'isNew',
  ]);
  const platform = data.platform;
  if (platform !== 'ios' && platform !== 'android' && platform !== 'web' && platform !== 'unknown')
    throw new SyncContractValidationError('Invalid device platform');
  if (typeof data.isNew !== 'boolean')
    throw new SyncContractValidationError('Invalid device enrollment');
  const userId = uuid(data.userId) as CloudUserId;
  const deviceId = uuid(data.deviceId) as DeviceEnrollmentId;
  if (userId === (deviceId as string))
    throw new SyncContractValidationError('Device and user IDs must differ');
  const enrolledAt = string(data.enrolledAt);
  if (!Number.isFinite(Date.parse(enrolledAt)))
    throw new SyncContractValidationError('Invalid enrollment date');
  return {
    userId,
    deviceId,
    installationKey: uuid(data.installationKey),
    platform,
    enrolledAt,
    isNew: data.isNew,
  };
}
export function parseOwnedWorkplacesResponse(value: unknown): OwnedWorkplacesResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'workplaces']);
  if (!Array.isArray(data.workplaces)) throw new SyncContractValidationError('Invalid workplaces');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaces: data.workplaces.map(item => {
      const row = object(item, [
        'workplaceId',
        'name',
        'icon',
        'defaultCurrencyCode',
        'updatedAt',
        'currentCheckpoint',
        'publishedAt',
      ]);
      return {
        workplaceId: uuid(row.workplaceId) as WorkplaceId,
        name: string(row.name),
        icon: string(row.icon),
        defaultCurrencyCode: string(row.defaultCurrencyCode),
        updatedAt: integer(row.updatedAt),
        currentCheckpoint: integer(row.currentCheckpoint),
        publishedAt: integer(row.publishedAt),
      };
    }),
  };
}
export function parseWorkplaceAccessAuthorizationResponse(
  value: unknown,
): WorkplaceAccessAuthorization {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'actingUserId',
    'originDeviceId',
    'role',
  ]);
  if (data.role !== 'owner') throw new SyncContractValidationError('Invalid workplace access role');
  const workplaceId = uuid(data.workplaceId) as WorkplaceId;
  const actingUserId = uuid(data.actingUserId) as CloudUserId;
  const originDeviceId = uuid(data.originDeviceId) as DeviceEnrollmentId;
  if (
    (actingUserId as string) === (originDeviceId as string) ||
    (workplaceId as string) === (actingUserId as string) ||
    (workplaceId as string) === (originDeviceId as string)
  ) {
    throw new SyncContractValidationError('Authorization IDs must be distinct');
  }
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId,
    actingUserId,
    originDeviceId,
    role: 'owner',
  };
}
export function parseSupabaseConfig(value: {
  url?: string;
  anonKey?: string;
  appEnv?: string;
}): SupabaseConfig | null {
  const url = value.url?.trim();
  const anonKey = value.anonKey?.trim();
  if (!url || !anonKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { url, anonKey, appEnv: value.appEnv?.trim() || 'development' };
}

function positiveInteger(value: unknown): number {
  const result = integer(value);
  if (result < 1) throw new SyncContractValidationError('Expected positive integer');
  return result;
}

function parseRevisionsMap(value: unknown): Record<string, number> {
  const raw = object(value);
  const result: Record<string, number> = {};
  for (const [key, rev] of Object.entries(raw)) {
    if (!key.includes(':')) {
      throw new SyncContractValidationError(`Invalid revision key "${key}"`);
    }
    result[key] = positiveInteger(rev);
  }
  return result;
}

export function parsePublishWorkplaceResponse(value: unknown): SyncPublishWorkplaceResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'ownerUserId',
    'publishedByDeviceId',
    'serverAcceptedAt',
    'checkpoint',
    'revisions',
    'acceptedAuditIds',
  ]);
  if (!Array.isArray(data.acceptedAuditIds))
    throw new SyncContractValidationError('Invalid acceptedAuditIds');
  const acceptedAuditIds = data.acceptedAuditIds.map(item => string(item));
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    ownerUserId: uuid(data.ownerUserId) as CloudUserId,
    publishedByDeviceId: uuid(data.publishedByDeviceId) as DeviceEnrollmentId,
    serverAcceptedAt: integer(data.serverAcceptedAt),
    checkpoint: positiveInteger(data.checkpoint),
    revisions: parseRevisionsMap(data.revisions),
    acceptedAuditIds,
  };
}

export function parseBeginPublishResponse(value: unknown): SyncBeginPublishResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'sessionId', 'status', 'workplaceId', 'result']);
  if (data.status !== 'staging' && data.status !== 'completed')
    throw new SyncContractValidationError('Invalid publish session status');
  const result =
    data.status === 'completed' ? parsePublishWorkplaceResponse(data.result) : undefined;
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    sessionId: uuid(data.sessionId),
    status: data.status,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    ...(result ? { result } : {}),
  };
}

export function parseUploadChunkResponse(value: unknown): SyncUploadChunkResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'sessionId', 'status', 'chunkIndex', 'recordCount']);
  if (data.status !== 'staging' && data.status !== 'completed')
    throw new SyncContractValidationError('Invalid publish chunk status');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    sessionId: uuid(data.sessionId),
    status: data.status,
    chunkIndex: integer(data.chunkIndex),
    recordCount: integer(data.recordCount),
  };
}

export function parseDownloadSnapshotResponse(value: unknown): SyncDownloadSnapshotResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'checkpoint',
    'serverSnapshotAt',
    'revisions',
    'snapshot',
    'hasMoreAuditLogs',
    'nextAuditCursor',
  ]);
  if (typeof data.hasMoreAuditLogs !== 'boolean')
    throw new SyncContractValidationError('Invalid hasMoreAuditLogs');
  if (data.nextAuditCursor !== null && typeof data.nextAuditCursor !== 'string')
    throw new SyncContractValidationError('Invalid nextAuditCursor');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    checkpoint: positiveInteger(data.checkpoint),
    serverSnapshotAt: integer(data.serverSnapshotAt),
    revisions: parseRevisionsMap(data.revisions),
    snapshot: data.snapshot,
    hasMoreAuditLogs: data.hasMoreAuditLogs,
    nextAuditCursor: data.nextAuditCursor,
  };
}

export function parseDownloadAuditPageResponse(value: unknown): SyncDownloadAuditPageResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'checkpoint',
    'auditLogs',
    'hasMoreAuditLogs',
    'nextAuditCursor',
  ]);
  if (!Array.isArray(data.auditLogs)) throw new SyncContractValidationError('Invalid auditLogs');
  if (typeof data.hasMoreAuditLogs !== 'boolean')
    throw new SyncContractValidationError('Invalid hasMoreAuditLogs');
  if (data.nextAuditCursor !== null && typeof data.nextAuditCursor !== 'string')
    throw new SyncContractValidationError('Invalid nextAuditCursor');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    checkpoint: positiveInteger(data.checkpoint),
    auditLogs: data.auditLogs,
    hasMoreAuditLogs: data.hasMoreAuditLogs,
    nextAuditCursor: data.nextAuditCursor,
  };
}

export type SyncConflictReason =
  | 'revision_mismatch'
  | 'accepted_deletion'
  | 'unique_constraint'
  | 'invariant_violation'
  | 'planned_occurrence_diverged';

export interface SyncConflictProposalPayload {
  conflictId: string;
  actionId: string;
  workplaceId: WorkplaceId;
  aggregateKey: string;
  entityType: string;
  entityId: string;
  conflictReason: SyncConflictReason;
  acceptedRevision: number;
  acceptedSeq: number;
  acceptedAt: number;
  acceptedByDeviceId: string | null;
  acceptedState: Record<string, unknown>;
  proposedBaseRevision: number | null;
  proposedActionKind: string;
}

export type SyncPushActionStatus =
  | 'applied'
  | 'duplicate_idempotent'
  | 'planned_occurrence_converged'
  | 'conflict'
  | 'rejected_dependency'
  | 'rejected_validation';

export interface SyncPushActionResult {
  actionId: string;
  status: SyncPushActionStatus;
  serverSeq?: number;
  serverAcceptedAt?: number;
  actingUserId?: CloudUserId;
  newRevisions?: Record<string, number>;
  acceptedAuditIds?: string[];
  canonicalJournalId?: string;
  nextOccurrence?: number;
  plannedPaymentStatus?: string;
  conflict?: SyncConflictProposalPayload;
  missingDependency?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface SyncPushActionsResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  results: SyncPushActionResult[];
}

export interface SyncPullChangeEntry {
  serverSeq: number;
  actionId: string;
  kind: string;
  actingUserId: CloudUserId;
  originDeviceId: DeviceEnrollmentId;
  clientEditedAt: number;
  serverAcceptedAt: number;
  revisions: Record<string, number>;
  entities: Record<string, unknown>;
  tombstones: unknown[];
  auditLogs: unknown[];
}

export interface SyncPullChangesResponse {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  workplaceId: WorkplaceId;
  fromSeq: number;
  nextSeq: number;
  hasMore: boolean;
  latestServerSeq: number;
  entries: SyncPullChangeEntry[];
}

const CONFLICT_REASONS = new Set<string>([
  'revision_mismatch',
  'accepted_deletion',
  'unique_constraint',
  'invariant_violation',
  'planned_occurrence_diverged',
]);

const PUSH_RESULT_STATUSES = new Set<string>([
  'applied',
  'duplicate_idempotent',
  'planned_occurrence_converged',
  'conflict',
  'rejected_dependency',
  'rejected_validation',
]);

function parseConflictProposal(value: unknown): SyncConflictProposalPayload {
  const data = object(value, [
    'conflictId',
    'actionId',
    'workplaceId',
    'aggregateKey',
    'entityType',
    'entityId',
    'conflictReason',
    'acceptedRevision',
    'acceptedSeq',
    'acceptedAt',
    'acceptedByDeviceId',
    'acceptedState',
    'proposedBaseRevision',
    'proposedActionKind',
  ]);
  const reason = string(data.conflictReason);
  if (!CONFLICT_REASONS.has(reason)) {
    throw new SyncContractValidationError(`Invalid conflictReason: ${reason}`);
  }
  const acceptedByDeviceId =
    data.acceptedByDeviceId === null ? null : string(data.acceptedByDeviceId);
  const proposedBaseRevision =
    data.proposedBaseRevision === null ? null : positiveInteger(data.proposedBaseRevision);
  return {
    conflictId: string(data.conflictId),
    actionId: string(data.actionId),
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    aggregateKey: string(data.aggregateKey),
    entityType: string(data.entityType),
    entityId: string(data.entityId),
    conflictReason: reason as SyncConflictReason,
    acceptedRevision: positiveInteger(data.acceptedRevision),
    acceptedSeq: positiveInteger(data.acceptedSeq),
    acceptedAt: integer(data.acceptedAt),
    acceptedByDeviceId,
    acceptedState: object(data.acceptedState),
    proposedBaseRevision,
    proposedActionKind: string(data.proposedActionKind),
  };
}

export function parsePushActionsResponse(value: unknown): SyncPushActionsResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'workplaceId', 'results']);
  if (!Array.isArray(data.results)) throw new SyncContractValidationError('Invalid push results');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    results: data.results.map(item => {
      const row = object(item, [
        'actionId',
        'status',
        'serverSeq',
        'serverAcceptedAt',
        'actingUserId',
        'newRevisions',
        'acceptedAuditIds',
        'canonicalJournalId',
        'nextOccurrence',
        'plannedPaymentStatus',
        'conflict',
        'missingDependency',
        'errorCode',
        'errorMessage',
      ]);
      const status = string(row.status);
      if (!PUSH_RESULT_STATUSES.has(status)) {
        throw new SyncContractValidationError(`Invalid push result status: ${status}`);
      }
      const parsed: SyncPushActionResult = {
        actionId: string(row.actionId),
        status: status as SyncPushActionStatus,
      };
      if (row.serverSeq !== undefined && row.serverSeq !== null)
        parsed.serverSeq = positiveInteger(row.serverSeq);
      if (row.serverAcceptedAt !== undefined && row.serverAcceptedAt !== null)
        parsed.serverAcceptedAt = integer(row.serverAcceptedAt);
      if (row.actingUserId !== undefined && row.actingUserId !== null)
        parsed.actingUserId = uuid(row.actingUserId) as CloudUserId;
      if (row.newRevisions !== undefined && row.newRevisions !== null)
        parsed.newRevisions = parseRevisionsMap(row.newRevisions);
      if (row.acceptedAuditIds !== undefined && row.acceptedAuditIds !== null) {
        if (!Array.isArray(row.acceptedAuditIds))
          throw new SyncContractValidationError('Invalid acceptedAuditIds');
        parsed.acceptedAuditIds = row.acceptedAuditIds.map(id => string(id));
      }
      if (row.canonicalJournalId !== undefined && row.canonicalJournalId !== null)
        parsed.canonicalJournalId = string(row.canonicalJournalId);
      if (row.nextOccurrence !== undefined && row.nextOccurrence !== null)
        parsed.nextOccurrence = integer(row.nextOccurrence);
      if (row.plannedPaymentStatus !== undefined && row.plannedPaymentStatus !== null)
        parsed.plannedPaymentStatus = string(row.plannedPaymentStatus);
      if (row.conflict !== undefined && row.conflict !== null)
        parsed.conflict = parseConflictProposal(row.conflict);
      if (row.missingDependency !== undefined && row.missingDependency !== null)
        parsed.missingDependency = string(row.missingDependency);
      if (row.errorCode !== undefined && row.errorCode !== null)
        parsed.errorCode = string(row.errorCode);
      if (row.errorMessage !== undefined && row.errorMessage !== null)
        parsed.errorMessage = string(row.errorMessage);
      return parsed;
    }),
  };
}

export function parsePullChangesResponse(value: unknown): SyncPullChangesResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'fromSeq',
    'nextSeq',
    'hasMore',
    'latestServerSeq',
    'entries',
  ]);
  if (typeof data.hasMore !== 'boolean') throw new SyncContractValidationError('Invalid hasMore');
  if (!Array.isArray(data.entries)) throw new SyncContractValidationError('Invalid entries');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    fromSeq: integer(data.fromSeq),
    nextSeq: integer(data.nextSeq),
    hasMore: data.hasMore,
    latestServerSeq: integer(data.latestServerSeq),
    entries: data.entries.map(item => {
      const row = object(item, [
        'serverSeq',
        'actionId',
        'kind',
        'actingUserId',
        'originDeviceId',
        'clientEditedAt',
        'serverAcceptedAt',
        'revisions',
        'entities',
        'tombstones',
        'auditLogs',
      ]);
      if (!Array.isArray(row.tombstones))
        throw new SyncContractValidationError('Invalid tombstones');
      if (!Array.isArray(row.auditLogs)) throw new SyncContractValidationError('Invalid auditLogs');
      return {
        serverSeq: positiveInteger(row.serverSeq),
        actionId: uuid(row.actionId),
        kind: string(row.kind),
        actingUserId: uuid(row.actingUserId) as CloudUserId,
        originDeviceId: uuid(row.originDeviceId) as DeviceEnrollmentId,
        clientEditedAt: integer(row.clientEditedAt),
        serverAcceptedAt: integer(row.serverAcceptedAt),
        revisions: parseRevisionsMap(row.revisions),
        entities: object(row.entities),
        tombstones: row.tombstones,
        auditLogs: row.auditLogs,
      };
    }),
  };
}

export function parseRequestWorkplaceDeletionResponse(
  value: unknown,
): RequestWorkplaceDeletionResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'lifecycleStatus',
    'deletionRequestedAt',
    'deletionExpiresAt',
    'alreadyPending',
  ]);
  if (data.lifecycleStatus !== 'deletion_pending')
    throw new SyncContractValidationError('Invalid lifecycleStatus');
  if (typeof data.alreadyPending !== 'boolean')
    throw new SyncContractValidationError('Invalid alreadyPending');
  const deletionRequestedAt = integer(data.deletionRequestedAt);
  const deletionExpiresAt = integer(data.deletionExpiresAt);
  if (deletionExpiresAt <= deletionRequestedAt)
    throw new SyncContractValidationError('deletionExpiresAt must exceed deletionRequestedAt');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    lifecycleStatus: 'deletion_pending',
    deletionRequestedAt,
    deletionExpiresAt,
    alreadyPending: data.alreadyPending,
  };
}

export function parsePendingDeletionWorkplacesResponse(
  value: unknown,
): PendingDeletionWorkplacesResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, ['contractVersion', 'workplaces']);
  if (!Array.isArray(data.workplaces)) throw new SyncContractValidationError('Invalid workplaces');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaces: data.workplaces.map(item => {
      const row = object(item, [
        'workplaceId',
        'name',
        'icon',
        'defaultCurrencyCode',
        'updatedAt',
        'currentCheckpoint',
        'publishedAt',
        'lifecycleStatus',
        'deletionRequestedAt',
        'deletionExpiresAt',
        'canRestore',
      ]);
      if (
        row.lifecycleStatus !== 'deletion_pending' &&
        row.lifecycleStatus !== 'deletion_expired'
      ) {
        throw new SyncContractValidationError('Invalid pending deletion lifecycleStatus');
      }
      if (typeof row.canRestore !== 'boolean') {
        throw new SyncContractValidationError('Invalid canRestore');
      }
      return {
        workplaceId: uuid(row.workplaceId) as WorkplaceId,
        name: string(row.name),
        icon: string(row.icon),
        defaultCurrencyCode: string(row.defaultCurrencyCode),
        updatedAt: integer(row.updatedAt),
        currentCheckpoint: integer(row.currentCheckpoint),
        publishedAt: integer(row.publishedAt),
        lifecycleStatus: row.lifecycleStatus,
        deletionRequestedAt: integer(row.deletionRequestedAt),
        deletionExpiresAt: integer(row.deletionExpiresAt),
        canRestore: row.canRestore,
      };
    }),
  };
}

export function parseRestoreWorkplaceResponse(value: unknown): RestoreWorkplaceResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'lifecycleStatus',
    'restored',
    'alreadyActive',
  ]);
  if (data.lifecycleStatus !== 'active')
    throw new SyncContractValidationError('Invalid lifecycleStatus');
  if (typeof data.restored !== 'boolean' || typeof data.alreadyActive !== 'boolean')
    throw new SyncContractValidationError('Invalid restore response flags');
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    lifecycleStatus: 'active',
    restored: data.restored,
    alreadyActive: data.alreadyActive,
  };
}

export function parseWorkplaceLifecycleStatusResponse(
  value: unknown,
): WorkplaceLifecycleStatusResponse {
  const raw = object(value);
  if (raw.contractVersion !== SYNC_CONTRACT_VERSION)
    throw new SyncContractVersionUnsupportedError('Unsupported sync contract');
  const data = object(raw, [
    'contractVersion',
    'workplaceId',
    'lifecycleStatus',
    'deletionRequestedAt',
    'deletionExpiresAt',
    'canRestore',
  ]);
  const lifecycleStatus = data.lifecycleStatus;
  if (
    lifecycleStatus !== 'active' &&
    lifecycleStatus !== 'deletion_pending' &&
    lifecycleStatus !== 'deletion_expired' &&
    lifecycleStatus !== 'not_found'
  ) {
    throw new SyncContractValidationError('Invalid lifecycleStatus');
  }
  if (typeof data.canRestore !== 'boolean') {
    throw new SyncContractValidationError('Invalid canRestore');
  }
  const deletionRequestedAt =
    data.deletionRequestedAt === null ? null : integer(data.deletionRequestedAt);
  const deletionExpiresAt =
    data.deletionExpiresAt === null ? null : integer(data.deletionExpiresAt);
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    workplaceId: uuid(data.workplaceId) as WorkplaceId,
    lifecycleStatus,
    deletionRequestedAt,
    deletionExpiresAt,
    canRestore: data.canRestore,
  };
}
