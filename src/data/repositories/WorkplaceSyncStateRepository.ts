import { database } from '@/src/data/database/Database';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import { parseRecordKey, type AuthUserId, type CloudIncarnationId } from '@/src/domain/sync/keys';
import {
  parseSyncCheckpoint,
  parseSyncMode,
  parseSyncPausedReason,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceSyncStateRecord,
} from '@/src/domain/sync/outboxState';
import {
  parsePendingPublishSnapshot,
  type PendingPublishSnapshot,
} from '@/src/domain/sync/pendingPublish';
import type { WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';
import { map, type Observable } from 'rxjs';

export type WorkplaceSyncStatePatch = Partial<{
  cloudWorkplaceId: string | null;
  cloudIncarnationId: string | null;
  syncMode: SyncMode;
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
  cloudDeletionExpiresAt: number | null;
  pendingPublishJson: string | null;
}>;
type StatePatch = WorkplaceSyncStatePatch;

export interface PendingPublishStateEntry {
  state: WorkplaceSyncStateRecord;
  pendingPublish: PendingPublishSnapshot;
}
const states = () => database.get<WorkplaceSyncState>('workplace_sync_states');
const revisions = () => database.get<SyncEntityRevision>('sync_entity_revisions');
export function validateWorkplaceId(id: WorkplaceId): void {
  if (!id.trim()) throw new Error('Invalid workplace ID');
}
function stateRecord(row: WorkplaceSyncState): WorkplaceSyncStateRecord {
  return {
    workplaceId: row.workplaceId,
    cloudWorkplaceId: row.cloudWorkplaceId ?? null,
    cloudIncarnationId: row.cloudIncarnationId ?? null,
    syncMode: parseSyncMode(row.syncMode),
    lastAcceptedCheckpoint: row.lastAcceptedCheckpoint,
    lastSyncedAt: row.lastSyncedAt ?? null,
    lastSyncError: row.lastSyncError ?? null,
    syncPausedReason: parseSyncPausedReason(row.syncPausedReason),
    cloudDeletionExpiresAt: row.cloudDeletionExpiresAt ?? null,
    hasPendingPublish: Boolean(row.pendingPublishJson),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}
function applyPatch(row: WorkplaceSyncState, patch: StatePatch): void {
  if (patch.cloudWorkplaceId !== undefined)
    row.cloudWorkplaceId = patch.cloudWorkplaceId ?? undefined;
  if (patch.cloudIncarnationId !== undefined)
    row.cloudIncarnationId = patch.cloudIncarnationId ?? undefined;
  if (patch.syncMode !== undefined) row.syncMode = parseSyncMode(patch.syncMode);
  if (patch.lastAcceptedCheckpoint !== undefined)
    row.lastAcceptedCheckpoint = parseSyncCheckpoint(patch.lastAcceptedCheckpoint);
  if (patch.lastSyncedAt !== undefined) row.lastSyncedAt = patch.lastSyncedAt ?? undefined;
  if (patch.lastSyncError !== undefined) row.lastSyncError = patch.lastSyncError ?? undefined;
  if (patch.syncPausedReason !== undefined)
    row.syncPausedReason = patch.syncPausedReason ?? undefined;
  if (patch.cloudDeletionExpiresAt !== undefined)
    row.cloudDeletionExpiresAt = patch.cloudDeletionExpiresAt ?? undefined;
  if (patch.pendingPublishJson !== undefined)
    row.pendingPublishJson = patch.pendingPublishJson ?? undefined;
}
export class WorkplaceSyncStateRepository {
  private readonly cloudLinkListeners = new Set<(workplaceId: WorkplaceId) => void>();

  subscribeToCommittedCloudLinks(listener: (workplaceId: WorkplaceId) => void): () => void {
    this.cloudLinkListeners.add(listener);
    return () => {
      this.cloudLinkListeners.delete(listener);
    };
  }

  notifyCloudLinked(workplaceId: WorkplaceId): void {
    for (const listener of [...this.cloudLinkListeners]) {
      listener(workplaceId);
    }
  }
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
  async listOutboxCaptureWorkplaceIds(): Promise<Set<WorkplaceId>> {
    const rows = await states()
      .query(
        Q.or(
          Q.where('cloud_workplace_id', Q.notEq(null)),
          Q.where('pending_publish_json', Q.notEq(null)),
        ),
      )
      .fetch();
    return new Set(rows.map(row => row.workplaceId));
  }
  async listPendingPublishStates(): Promise<PendingPublishStateEntry[]> {
    const rows = await states()
      .query(Q.where('pending_publish_json', Q.notEq(null)))
      .fetch();
    const entries: PendingPublishStateEntry[] = [];
    for (const row of rows) {
      const pendingPublish = parsePendingPublishSnapshot(row.pendingPublishJson);
      if (pendingPublish) {
        if (pendingPublish.workplaceId !== row.workplaceId) {
          throw new Error('Pending publish snapshot belongs to a different Workplace');
        }
        entries.push({ state: stateRecord(row), pendingPublish });
      }
    }
    return entries;
  }
  async findPendingPublishState(id: WorkplaceId): Promise<PendingPublishStateEntry | null> {
    const row = await this.findRow(id);
    if (!row) return null;
    const pendingPublish = parsePendingPublishSnapshot(row.pendingPublishJson);
    if (pendingPublish && pendingPublish.workplaceId !== id) {
      throw new Error('Pending publish snapshot belongs to a different Workplace');
    }
    return pendingPublish ? { state: stateRecord(row), pendingPublish } : null;
  }
  async findPendingPublishSnapshot(id: WorkplaceId): Promise<PendingPublishSnapshot | null> {
    const row = await this.findRow(id);
    const pendingPublish = row ? parsePendingPublishSnapshot(row.pendingPublishJson) : null;
    if (pendingPublish && pendingPublish.workplaceId !== id) {
      throw new Error('Pending publish snapshot belongs to a different Workplace');
    }
    return pendingPublish;
  }
  async findCloudLinkedWorkplaceIds(ids: readonly WorkplaceId[]): Promise<Set<WorkplaceId>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Set();
    unique.forEach(validateWorkplaceId);
    const rows = await states()
      .query(Q.where('workplace_id', Q.oneOf(unique)), Q.where('cloud_workplace_id', Q.notEq(null)))
      .fetch();
    return new Set(rows.map(row => row.workplaceId));
  }
  observeState(id: WorkplaceId): Observable<WorkplaceSyncStateRecord | null> {
    validateWorkplaceId(id);
    return states()
      .query(Q.where('workplace_id', id))
      .observeWithColumns([
        'cloud_workplace_id',
        'cloud_incarnation_id',
        'sync_mode',
        'last_accepted_checkpoint',
        'last_synced_at',
        'last_sync_error',
        'sync_paused_reason',
        'cloud_deletion_expires_at',
        'pending_publish_json',
        'updated_at',
      ])
      .pipe(map(rows => (rows[0] ? stateRecord(rows[0]) : null)));
  }
  private prepareState(
    id: WorkplaceId,
    row: WorkplaceSyncState | undefined,
    patch: StatePatch,
    allowCheckpointReset = false,
  ): WorkplaceSyncState {
    if (patch.syncMode !== undefined) parseSyncMode(patch.syncMode);
    if (patch.lastAcceptedCheckpoint !== undefined)
      parseSyncCheckpoint(patch.lastAcceptedCheckpoint);
    if (
      !allowCheckpointReset &&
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
  async upsertExistingState(
    id: WorkplaceId,
    patch: StatePatch,
    options?: { expectedCloudWorkplaceId?: string | null },
  ): Promise<WorkplaceSyncStateRecord | null> {
    return database.write(async () => {
      const existing = await this.findRow(id);
      if (!existing) return null;
      if (
        options?.expectedCloudWorkplaceId !== undefined &&
        (existing.cloudWorkplaceId ?? null) !== options.expectedCloudWorkplaceId
      ) {
        return null;
      }
      const row = this.prepareState(id, existing, patch);
      await database.batch(row);
      return stateRecord(row);
    });
  }
  async getEntityRevisions(
    id: WorkplaceId,
    keys?: readonly string[],
  ): Promise<Record<string, number>> {
    validateWorkplaceId(id);
    if (keys && keys.length === 0) return {};
    const clauses = [Q.where('workplace_id', id)];
    if (keys) clauses.push(Q.where('aggregate_key', Q.oneOf([...keys])));
    const rows = await revisions()
      .query(...clauses)
      .fetch();
    const result: Record<string, number> = {};
    for (const row of rows) result[parseRecordKey(row.aggregateKey)] = row.revision;
    return result;
  }
  private async prepareEntityRevisionChanges(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq: number | undefined,
    mode: 'upsert' | 'replace',
  ): Promise<() => Model[]> {
    validateWorkplaceId(id);
    const entries = Object.entries(values).flatMap(([raw, value]) => {
      if (!Number.isSafeInteger(value) || value < 1) return [];
      return [{ key: parseRecordKey(raw), value }];
    });
    if (mode === 'upsert' && entries.length === 0) return () => [];
    const rows =
      mode === 'replace'
        ? await revisions().query(Q.where('workplace_id', id)).fetch()
        : await revisions()
            .query(
              Q.where('workplace_id', id),
              Q.where('aggregate_key', Q.oneOf(entries.map(e => e.key))),
            )
            .fetch();
    const existing = new Map(rows.map(row => [row.aggregateKey, row]));
    const nextKeys = new Set<string>(entries.map(e => e.key));
    return () => {
      const upserts = entries.map(({ key, value }) => {
        const row = existing.get(key);
        return row
          ? row.prepareUpdate(record => {
              record.revision = mode === 'replace' ? value : Math.max(record.revision, value);
              if (serverSeq !== undefined) {
                record.serverSeq =
                  mode === 'replace' ? serverSeq : Math.max(record.serverSeq ?? 0, serverSeq);
              }
            })
          : revisions().prepareCreate(record => {
              record._raw.id = `${id}:${key}`;
              record.workplaceId = id;
              record.aggregateKey = key;
              record.revision = value;
              record.serverSeq = serverSeq;
            });
      });
      if (mode === 'upsert') return upserts;
      const removals = rows
        .filter(row => !nextKeys.has(row.aggregateKey))
        .map(row => row.prepareDestroyPermanently());
      return [...removals, ...upserts];
    };
  }

  prepareEntityRevisionUpserts(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq?: number,
  ): Promise<() => Model[]> {
    return this.prepareEntityRevisionChanges(id, values, serverSeq, 'upsert');
  }

  prepareClearEntityRevisions(id: WorkplaceId): Promise<() => Model[]> {
    return this.prepareEntityRevisionChanges(id, {}, undefined, 'replace');
  }

  async preparePublishedState(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq: number,
    patch: StatePatch,
  ): Promise<() => Model[]> {
    const [prepareRevisions, existing] = await Promise.all([
      this.prepareEntityRevisionChanges(id, values, serverSeq, 'replace'),
      this.findRow(id),
    ]);
    return () => [...prepareRevisions(), this.prepareState(id, existing, patch, true)];
  }
  async recordPendingPublishError(
    id: WorkplaceId,
    errorMessage: string,
    expected?: { userId?: AuthUserId; incarnationId?: CloudIncarnationId },
  ): Promise<boolean> {
    return database.write(async () => {
      const existing = await this.findRow(id);
      if (!existing || existing.cloudWorkplaceId) return false;
      const existingPending = parsePendingPublishSnapshot(existing.pendingPublishJson);
      if (!existingPending || existingPending.workplaceId !== id) return false;
      if (expected?.userId !== undefined && existingPending.userId !== expected.userId)
        return false;
      if (
        expected?.incarnationId !== undefined &&
        existingPending.incarnationId !== expected.incarnationId
      ) {
        return false;
      }
      const row = this.prepareState(id, existing, { lastSyncError: errorMessage });
      await database.batch(row);
      return true;
    });
  }
  async prepareClearStalePendingPublish(id: WorkplaceId): Promise<(() => Model[]) | null> {
    const existing = await this.findRow(id);
    if (!existing || !existing.pendingPublishJson) return null;
    const row = this.prepareState(id, existing, { pendingPublishJson: null });
    return () => [row];
  }
  async prepareBeginPendingPublish(
    id: WorkplaceId,
    snapshot: PendingPublishSnapshot,
  ): Promise<{
    prepareRevisionOps: () => Model[];
    prepareStateOp: () => Model;
  }> {
    if (snapshot.workplaceId !== id) {
      throw new Error('Pending publish snapshot belongs to a different Workplace');
    }
    const [prepareRevisionOps, existing] = await Promise.all([
      this.prepareClearEntityRevisions(id),
      this.findRow(id),
    ]);
    const serialized = JSON.stringify(snapshot);
    return {
      prepareRevisionOps,
      prepareStateOp: () =>
        this.prepareState(id, existing, {
          pendingPublishJson: serialized,
          lastSyncError: null,
        }),
    };
  }
  async prepareCommitPublishedState(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq: number,
    expected: {
      userId: AuthUserId;
      incarnationId: CloudIncarnationId;
    },
    patch: StatePatch,
  ): Promise<
    | {
        status: 'ready';
        prepareRevisionOps: () => Model[];
        prepareStateOp: () => Model;
      }
    | { status: 'aborted' }
  > {
    const existing = await this.findRow(id);
    if (!existing) return { status: 'aborted' };
    const existingPending = parsePendingPublishSnapshot(existing.pendingPublishJson);
    if (
      !existingPending ||
      existingPending.workplaceId !== id ||
      existing.cloudWorkplaceId ||
      existingPending.userId !== expected.userId ||
      existingPending.incarnationId !== expected.incarnationId
    ) {
      return { status: 'aborted' };
    }
    const prepareRevisionOps = await this.prepareEntityRevisionChanges(
      id,
      values,
      serverSeq,
      'replace',
    );
    return {
      status: 'ready',
      prepareRevisionOps,
      prepareStateOp: () =>
        this.prepareState(
          id,
          existing,
          {
            ...patch,
            pendingPublishJson: null,
          },
          true,
        ),
    };
  }
  async prepareAbortPendingPublishState(
    id: WorkplaceId,
    expected?: { userId?: AuthUserId; incarnationId?: CloudIncarnationId },
  ): Promise<{
    maxIncludedOutboxSeq: number;
    prepareRevisionOps: () => Model[];
    prepareStateOp: () => Model;
  } | null> {
    const existing = await this.findRow(id);
    if (!existing || existing.cloudWorkplaceId) return null;
    const existingPending = parsePendingPublishSnapshot(existing.pendingPublishJson);
    if (!existingPending) return null;
    if (existingPending.workplaceId !== id) {
      throw new Error('Pending publish snapshot belongs to a different Workplace');
    }
    if (expected?.userId !== undefined && existingPending.userId !== expected.userId) return null;
    if (
      expected?.incarnationId !== undefined &&
      existingPending.incarnationId !== expected.incarnationId
    ) {
      return null;
    }
    const prepareRevisionOps = await this.prepareEntityRevisionChanges(
      id,
      existingPending.priorEntityRevisions,
      undefined,
      'replace',
    );
    return {
      maxIncludedOutboxSeq: existingPending.maxIncludedOutboxSeq,
      prepareRevisionOps,
      prepareStateOp: () =>
        this.prepareState(id, existing, {
          pendingPublishJson: null,
        }),
    };
  }
  async prepareDownloadedState(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq: number,
    patch: StatePatch,
  ): Promise<{
    prepareRevisionOps: () => Model[];
    prepareStateOp: () => Model;
  }> {
    const [prepareRevisionOps, existing] = await Promise.all([
      this.prepareEntityRevisionUpserts(id, values, serverSeq),
      this.findRow(id),
    ]);
    return {
      prepareRevisionOps,
      prepareStateOp: () =>
        this.prepareState(id, existing, {
          ...patch,
          pendingPublishJson: null,
        }),
    };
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
  async prepareAcceptedStateForExisting(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    serverSeq: number,
    patch?: StatePatch,
  ): Promise<(() => Model[]) | null> {
    const existing = await this.findRow(id);
    if (!existing || !existing.cloudWorkplaceId) return null;
    const prepareRevisions = await this.prepareEntityRevisionUpserts(id, values, serverSeq);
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
                      existing.lastAcceptedCheckpoint,
                      patch.lastAcceptedCheckpoint,
                    ),
                  }),
            }),
          ]
        : []),
    ];
  }
}
export const workplaceSyncStateRepository = new WorkplaceSyncStateRepository();
