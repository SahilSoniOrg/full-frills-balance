import { database } from '@/src/data/database/Database';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import { validateWorkplaceId } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type {
  SyncConflictProposalPayload,
  SyncConflictReason,
} from '@/src/services/sync/contracts';
import type {
  SyncActionId,
  SyncActionKind,
  SyncAggregateKey,
  SyncEntityType,
  SyncOutboxActionRecord,
} from '@/src/services/sync/outboxContracts';
import type { WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';
import { type Observable } from 'rxjs';

export type SyncConflictStatus = 'open' | 'resolved_cloud' | 'resolved_mine' | 'discarded';

export interface SyncConflictRecord {
  workplaceId: WorkplaceId;
  conflictId: string;
  actionId: SyncActionId;
  aggregateKey: SyncAggregateKey;
  entityType: SyncEntityType;
  entityId: string;
  status: SyncConflictStatus;
  conflictReason: SyncConflictReason;
  acceptedRevision: number;
  acceptedSeq: number;
  acceptedAt: number;
  acceptedByDeviceId: string | null;
  acceptedState: Record<string, unknown>;
  proposedBaseRevision: number | null;
  proposedActionKind: SyncActionKind;
  proposedAction: unknown;
  createdAt: number;
  updatedAt: number;
}

export interface PersistSyncConflictInput {
  workplaceId: WorkplaceId;
  proposal: SyncConflictProposalPayload;
  proposedAction: unknown;
}

const conflicts = () => database.get<SyncConflict>('sync_conflicts');
const outbox = () => database.get<SyncOutboxAction>('sync_outbox_actions');

function toRecord(row: SyncConflict): SyncConflictRecord {
  return {
    workplaceId: row.workplaceId,
    conflictId: row.conflictId,
    actionId: row.actionId as SyncActionId,
    aggregateKey: row.aggregateKey as SyncAggregateKey,
    entityType: row.entityType as SyncEntityType,
    entityId: row.entityId,
    status: row.status as SyncConflictStatus,
    conflictReason: row.conflictReason as SyncConflictReason,
    acceptedRevision: row.acceptedRevision,
    acceptedSeq: row.acceptedSeq,
    acceptedAt: row.acceptedAt,
    acceptedByDeviceId: row.acceptedByDeviceId ?? null,
    acceptedState: JSON.parse(row.acceptedStateJson) as Record<string, unknown>,
    proposedBaseRevision: row.proposedBaseRevision ?? null,
    proposedActionKind: row.proposedActionKind as SyncActionKind,
    proposedAction: JSON.parse(row.proposedActionJson),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

export class SyncConflictRepository {
  prepareUpsertSync(
    existingByActionId: ReadonlyMap<string, SyncConflict>,
    input: PersistSyncConflictInput,
  ): Model {
    validateWorkplaceId(input.workplaceId);
    const { proposal } = input;
    const existing = existingByActionId.get(proposal.actionId);
    const acceptedStateJson = JSON.stringify(proposal.acceptedState ?? {});
    const proposedActionJson = JSON.stringify(input.proposedAction ?? {});
    if (existing) {
      return existing.prepareUpdate(row => {
        row.conflictId = proposal.conflictId;
        row.aggregateKey = proposal.aggregateKey;
        row.entityType = proposal.entityType;
        row.entityId = proposal.entityId;
        row.status = 'open';
        row.conflictReason = proposal.conflictReason;
        row.acceptedRevision = proposal.acceptedRevision;
        row.acceptedSeq = proposal.acceptedSeq;
        row.acceptedAt = proposal.acceptedAt;
        row.acceptedByDeviceId = proposal.acceptedByDeviceId ?? undefined;
        row.acceptedStateJson = acceptedStateJson;
        row.proposedBaseRevision = proposal.proposedBaseRevision ?? undefined;
        row.proposedActionKind = proposal.proposedActionKind;
        row.proposedActionJson = proposedActionJson;
      });
    }
    return conflicts().prepareCreate(row => {
      row._raw.id = `${input.workplaceId}:${proposal.conflictId}`;
      row.workplaceId = input.workplaceId;
      row.conflictId = proposal.conflictId;
      row.actionId = proposal.actionId;
      row.aggregateKey = proposal.aggregateKey;
      row.entityType = proposal.entityType;
      row.entityId = proposal.entityId;
      row.status = 'open';
      row.conflictReason = proposal.conflictReason;
      row.acceptedRevision = proposal.acceptedRevision;
      row.acceptedSeq = proposal.acceptedSeq;
      row.acceptedAt = proposal.acceptedAt;
      row.acceptedByDeviceId = proposal.acceptedByDeviceId ?? undefined;
      row.acceptedStateJson = acceptedStateJson;
      row.proposedBaseRevision = proposal.proposedBaseRevision ?? undefined;
      row.proposedActionKind = proposal.proposedActionKind;
      row.proposedActionJson = proposedActionJson;
    });
  }

  /**
   * Atomically persists a conflict envelope returned from push, marks the offending outbox
   * action conflicted, and holds any pending outbox actions that depend on it so unrelated
   * actions continue syncing.
   */
  async recordPushConflict(
    workplaceId: WorkplaceId,
    proposal: SyncConflictProposalPayload,
    proposedAction: SyncOutboxActionRecord,
  ): Promise<void> {
    validateWorkplaceId(workplaceId);
    await database.write(async () => {
      const [existingConflicts, workplaceOutbox] = await Promise.all([
        conflicts()
          .query(Q.where('workplace_id', workplaceId), Q.where('action_id', proposal.actionId))
          .fetch(),
        outbox()
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
      ]);

      const existingByActionId = new Map(existingConflicts.map(row => [row.actionId, row]));
      const ops: Model[] = [
        this.prepareUpsertSync(existingByActionId, {
          workplaceId,
          proposal,
          proposedAction,
        }),
      ];

      const blockedActionIds = new Set<string>([proposal.actionId]);
      const blockedAggregateKeys = new Set<string>([
        proposal.aggregateKey,
        ...proposedAction.aggregateKeys,
      ]);

      for (const row of workplaceOutbox) {
        if (row.actionId === proposal.actionId) {
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'conflicted';
              item.lastErrorCode = proposal.conflictReason;
              item.lastErrorMessage = `Conflict on ${proposal.aggregateKey} (${proposal.conflictReason})`;
              item.nextRetryAt = undefined;
            }),
          );
          continue;
        }
        if (row.status !== 'pending' && row.status !== 'in_flight') continue;
        const prereqs: string[] = JSON.parse(row.prerequisiteActionIdsJson);
        const deps: string[] = JSON.parse(row.dependenciesJson);
        const keys: string[] = JSON.parse(row.aggregateKeysJson);
        const dependsOnBlocked =
          prereqs.some(id => blockedActionIds.has(id)) ||
          deps.some(key => blockedAggregateKeys.has(key)) ||
          keys.some(key => blockedAggregateKeys.has(key));
        if (dependsOnBlocked) {
          blockedActionIds.add(row.actionId);
          for (const key of keys) blockedAggregateKeys.add(key);
          ops.push(
            row.prepareUpdate(item => {
              item.status = 'held';
              item.lastErrorCode = 'HELD_BY_CONFLICT';
              item.lastErrorMessage = `Waiting on conflict ${proposal.conflictId}`;
            }),
          );
        }
      }

      await database.batch(ops);
    });
  }

  async listOpenConflicts(workplaceId: WorkplaceId): Promise<SyncConflictRecord[]> {
    validateWorkplaceId(workplaceId);
    const rows = await conflicts()
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('status', 'open'),
        Q.sortBy('created_at', Q.asc),
      )
      .fetch();
    return rows.map(toRecord);
  }

  async countOpenConflicts(workplaceId: WorkplaceId): Promise<number> {
    validateWorkplaceId(workplaceId);
    return conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
      .fetchCount();
  }

  observeOpenConflictCount(workplaceId: WorkplaceId): Observable<number> {
    validateWorkplaceId(workplaceId);
    return conflicts()
      .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
      .observeCount(false);
  }
}

export const syncConflictRepository = new SyncConflictRepository();
