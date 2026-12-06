import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import type {
  LoadedSyncEntities,
  SyncEntityIdCollection,
} from '@/src/data/repositories/syncEntityStore';
import type { SyncConflictEntityType } from '@/src/services/sync/conflictEntityTypes';
import type { SyncConflictReason } from '@/src/services/sync/contracts';
import type {
  SyncActionKind,
  SyncAggregateKey,
  SyncAuditEventPayload,
  SyncBaseRevisions,
} from '@/src/services/sync/outboxContracts';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export interface StoredProposedActionEnvelope {
  actionId?: string;
  kind: SyncActionKind;
  primaryAggregateKey?: SyncAggregateKey;
  aggregateKeys?: SyncAggregateKey[];
  baseRevisions?: SyncBaseRevisions;
  dependencies?: SyncAggregateKey[];
  payload: Record<string, unknown>;
  auditEvents?: SyncAuditEventPayload[];
  clientEditedAt?: number;
}

export interface ConflictResolutionContextSnapshot {
  workplaceId: WorkplaceId;
  conflictId: string;
  aggregateKey: SyncAggregateKey;
  entityType: SyncConflictEntityType;
  entityId: string;
  conflictReason: SyncConflictReason;
  acceptedRevision: number;
  acceptedState: Record<string, unknown>;
  proposedActionKind: SyncActionKind;
  proposedAction: StoredProposedActionEnvelope;
}

export interface PreparedKeepMineProposal {
  kind: SyncActionKind;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: SyncAggregateKey[];
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  payload: Record<string, unknown>;
  auditEvents: SyncAuditEventPayload[];
  localAuditEventsToCreate: SyncAuditEventPayload[];
  clientEditedAt: number;
}

export interface LocalApplySideEffects {
  ops: Model[];
  stagedActiveOverrides: Map<SyncAggregateKey, boolean>;
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildRequests: BalanceRebuildRequest[];
}

export interface SyncConflictEntityOperation {
  readonly entityType: SyncConflictEntityType;
  collectTargetIds(conflict: ConflictResolutionContextSnapshot, ids: SyncEntityIdCollection): void;
  prepareKeepMineProposal(
    conflict: ConflictResolutionContextSnapshot,
    loaded: LoadedSyncEntities,
    knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
    nowMs: number,
  ): PreparedKeepMineProposal;
  prepareLocalApplyForProposal(
    workplaceId: WorkplaceId,
    proposal: PreparedKeepMineProposal,
    loaded: LoadedSyncEntities,
  ): LocalApplySideEffects;
  prepareLocalApplyForAcceptedState(
    workplaceId: WorkplaceId,
    conflict: ConflictResolutionContextSnapshot,
    loaded: LoadedSyncEntities,
  ): LocalApplySideEffects;
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function emptySideEffects(): LocalApplySideEffects {
  return {
    ops: [],
    stagedActiveOverrides: new Map(),
    updatedSettings: null,
    rebuildRequests: [],
  };
}
