import { database } from '@/src/data/database/Database';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import { parseSyncAggregateKey, type SyncAggregateKey } from '@/src/domain/sync/keys';
import {
  parseSyncCheckpoint,
  parseSyncMode,
  parseSyncPausedReason,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceSyncStateRecord,
} from '@/src/domain/sync/outboxState';
import type { WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';
import { map, type Observable } from 'rxjs';

type StatePatch = Partial<{
  cloudWorkplaceId: string | null;
  cloudDeviceEnrollmentId: string | null;
  syncMode: SyncMode;
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionRequestedAt: number | null;
  cloudDeletionExpiresAt: number | null;
}>;
const states = () => database.get<WorkplaceSyncState>('workplace_sync_states');
const revisions = () => database.get<SyncEntityRevision>('sync_entity_revisions');
export function validateWorkplaceId(id: WorkplaceId): void {
  if (!id.trim()) throw new Error('Invalid workplace ID');
}
function stateRecord(row: WorkplaceSyncState): WorkplaceSyncStateRecord {
  return {
    workplaceId: row.workplaceId,
    cloudWorkplaceId: row.cloudWorkplaceId ?? null,
    cloudDeviceEnrollmentId: row.cloudDeviceEnrollmentId ?? null,
    syncMode: parseSyncMode(row.syncMode),
    lastAcceptedCheckpoint: row.lastAcceptedCheckpoint,
    lastSyncedAt: row.lastSyncedAt ?? null,
    lastSyncError: row.lastSyncError ?? null,
    syncPausedReason: parseSyncPausedReason(row.syncPausedReason),
    cloudDeletionRequestedAt: row.cloudDeletionRequestedAt ?? null,
    cloudDeletionExpiresAt: row.cloudDeletionExpiresAt ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}
function applyPatch(row: WorkplaceSyncState, patch: StatePatch): void {
  if (patch.cloudWorkplaceId !== undefined)
    row.cloudWorkplaceId = patch.cloudWorkplaceId ?? undefined;
  if (patch.cloudDeviceEnrollmentId !== undefined)
    row.cloudDeviceEnrollmentId = patch.cloudDeviceEnrollmentId ?? undefined;
  if (patch.syncMode !== undefined) row.syncMode = parseSyncMode(patch.syncMode);
  if (patch.lastAcceptedCheckpoint !== undefined)
    row.lastAcceptedCheckpoint = parseSyncCheckpoint(patch.lastAcceptedCheckpoint);
  if (patch.lastSyncedAt !== undefined) row.lastSyncedAt = patch.lastSyncedAt ?? undefined;
  if (patch.lastSyncError !== undefined) row.lastSyncError = patch.lastSyncError ?? undefined;
  if (patch.syncPausedReason !== undefined)
    row.syncPausedReason = patch.syncPausedReason ?? undefined;
  if (patch.cloudDeletionRequestedAt !== undefined)
    row.cloudDeletionRequestedAt = patch.cloudDeletionRequestedAt ?? undefined;
  if (patch.cloudDeletionExpiresAt !== undefined)
    row.cloudDeletionExpiresAt = patch.cloudDeletionExpiresAt ?? undefined;
}
export class WorkplaceSyncStateRepository {
  private async findRow(id: WorkplaceId) {
    validateWorkplaceId(id);
    return (await states().query(Q.where('workplace_id', id)).fetch())[0];
  }
  async findState(id: WorkplaceId): Promise<WorkplaceSyncStateRecord | null> {
    const row = await this.findRow(id);
    return row ? stateRecord(row) : null;
  }
  async listSyncedStates(): Promise<WorkplaceSyncStateRecord[]> {
    const rows = await states()
      .query(Q.where('cloud_workplace_id', Q.notEq(null)))
      .fetch();
    return rows.map(stateRecord);
  }
  observeState(id: WorkplaceId): Observable<WorkplaceSyncStateRecord | null> {
    validateWorkplaceId(id);
    return states()
      .query(Q.where('workplace_id', id))
      .observeWithColumns([
        'cloud_workplace_id',
        'cloud_device_enrollment_id',
        'sync_mode',
        'last_accepted_checkpoint',
        'last_synced_at',
        'last_sync_error',
        'sync_paused_reason',
        'cloud_deletion_requested_at',
        'cloud_deletion_expires_at',
        'updated_at',
      ])
      .pipe(map(rows => (rows[0] ? stateRecord(rows[0]) : null)));
  }
  private prepareState(
    id: WorkplaceId,
    row: WorkplaceSyncState | undefined,
    patch: StatePatch,
  ): WorkplaceSyncState {
    if (patch.syncMode !== undefined) parseSyncMode(patch.syncMode);
    if (patch.lastAcceptedCheckpoint !== undefined)
      parseSyncCheckpoint(patch.lastAcceptedCheckpoint);
    if (
      row &&
      patch.lastAcceptedCheckpoint !== undefined &&
      patch.lastAcceptedCheckpoint < row.lastAcceptedCheckpoint
    )
      throw new Error('Sync checkpoint cannot regress');
    return row
      ? row.prepareUpdate(record => applyPatch(record, patch))
      : states().prepareCreate(record => {
          record._raw.id = id;
          record.workplaceId = id;
          record.syncMode = 'off';
          record.lastAcceptedCheckpoint = 0;
          applyPatch(record, patch);
        });
  }
  async upsertState(id: WorkplaceId, patch: StatePatch): Promise<WorkplaceSyncStateRecord> {
    return database.write(async () => {
      const row = this.prepareState(id, await this.findRow(id), patch);
      await database.batch(row);
      return stateRecord(row);
    });
  }
  async getEntityRevisions(
    id: WorkplaceId,
    keys?: readonly SyncAggregateKey[],
  ): Promise<Record<SyncAggregateKey, number>> {
    validateWorkplaceId(id);
    if (keys && keys.length === 0) return {};
    const clauses = [Q.where('workplace_id', id)];
    if (keys) clauses.push(Q.where('aggregate_key', Q.oneOf([...keys])));
    const rows = await revisions()
      .query(...clauses)
      .fetch();
    const result: Record<SyncAggregateKey, number> = {};
    for (const row of rows) {
      const key = parseSyncAggregateKey(row.aggregateKey);
      result[key] = row.revision;
    }
    return result;
  }
  async prepareEntityRevisionUpserts(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq?: number,
  ): Promise<() => Model[]> {
    validateWorkplaceId(id);
    const entries = Object.entries(values).map(([raw, value]) => {
      const key = parseSyncAggregateKey(raw);
      if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid entity revision');
      return { key, value };
    });
    if (entries.length === 0) return () => [];
    const rows = await revisions()
      .query(
        Q.where('workplace_id', id),
        Q.where('aggregate_key', Q.oneOf(entries.map(e => e.key))),
      )
      .fetch();
    const existing = new Map(rows.map(row => [row.aggregateKey, row]));
    return () =>
      entries.map(({ key, value }) => {
        const row = existing.get(key);
        return row
          ? row.prepareUpdate(record => {
              record.revision = Math.max(record.revision, value);
              if (serverSeq !== undefined)
                record.serverSeq = Math.max(record.serverSeq ?? 0, serverSeq);
            })
          : revisions().prepareCreate(record => {
              record._raw.id = `${id}:${key}`;
              record.workplaceId = id;
              record.aggregateKey = key;
              record.revision = value;
              record.serverSeq = serverSeq;
            });
      });
  }
  async prepareAcceptedState(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq: number,
    patch?: StatePatch,
  ): Promise<() => Model[]> {
    const [prepareRevisions, existing] = await Promise.all([
      this.prepareEntityRevisionUpserts(id, values, serverSeq),
      patch ? this.findRow(id) : Promise.resolve(undefined),
    ]);
    return () => [
      ...prepareRevisions(),
      ...(patch
        ? [
            this.prepareState(id, existing, {
              ...patch,
              ...(patch.lastAcceptedCheckpoint === undefined
                ? {}
                : {
                    lastAcceptedCheckpoint: Math.max(
                      existing?.lastAcceptedCheckpoint ?? 0,
                      patch.lastAcceptedCheckpoint,
                    ),
                  }),
            }),
          ]
        : []),
    ];
  }

  async advanceCheckpoint(
    id: WorkplaceId,
    next: number,
    options?: {
      lastSyncedAt?: number;
      entityRevisions?: Readonly<Record<string, number>>;
      pruneAppliedActions?: boolean;
    },
  ): Promise<WorkplaceSyncStateRecord> {
    parseSyncCheckpoint(next);
    return database.write(async () => {
      const existing = await this.findRow(id);
      const prepareRevisions = options?.entityRevisions
        ? await this.prepareEntityRevisionUpserts(id, options.entityRevisions, next)
        : () => [];
      const prune = options?.pruneAppliedActions
        ? await database
            .get<SyncOutboxAction>('sync_outbox_actions')
            .query(
              Q.where('workplace_id', id),
              Q.where('status', 'applied'),
              Q.where('server_seq', Q.notEq(null)),
              Q.where('server_seq', Q.lte(next)),
            )
            .fetch()
        : [];
      const row = this.prepareState(id, existing, {
        lastAcceptedCheckpoint: next,
        ...(options?.lastSyncedAt === undefined ? {} : { lastSyncedAt: options.lastSyncedAt }),
      });
      await database.batch([
        row,
        ...prepareRevisions(),
        ...prune.map(action => action.prepareDestroyPermanently()),
      ]);
      return stateRecord(row);
    });
  }
}
export const workplaceSyncStateRepository = new WorkplaceSyncStateRepository();
