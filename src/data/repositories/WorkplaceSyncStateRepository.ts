import { database } from '@/src/data/database/Database';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import SyncEntityRevision from '@/src/data/models/SyncEntityRevision';
import { parseRecordKey } from '@/src/domain/sync/keys';
import {
  isSyncPausedReason,
  type SyncMode,
  type SyncPausedReason,
  type WorkplaceSyncStateRecord,
} from '@/src/domain/sync/outboxState';
import type { WorkplaceId } from '@/src/types/ids';
import { Model, Q } from '@nozbe/watermelondb';
import { map, type Observable } from 'rxjs';

type WorkplaceSyncStatePatch = Partial<{
  cloudWorkplaceId: string | null;
  cloudAccountUserId: string | null;
  pendingPublishId: string | null;
  pendingPublishSnapshotJson: string | null;
  syncMode: SyncMode;
  lastAcceptedCheckpoint: number;
  lastSyncedAt: number | null;
  lastSyncError: string | null;
  syncPausedReason: SyncPausedReason;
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
    cloudAccountUserId: row.cloudAccountUserId ?? null,
    syncMode: row.syncMode === 'automatic' ? 'automatic' : 'off',
    lastAcceptedCheckpoint: row.lastAcceptedCheckpoint,
    lastSyncedAt: row.lastSyncedAt ?? null,
    lastSyncError: row.lastSyncError ?? null,
    syncPausedReason: isSyncPausedReason(row.syncPausedReason) ? row.syncPausedReason : null,
    cloudDeletionExpiresAt: row.cloudDeletionExpiresAt ?? null,
    hasPendingPublish: Boolean(row.pendingPublishId),
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

function applyPatch(row: WorkplaceSyncState, patch: WorkplaceSyncStatePatch): void {
  if (patch.cloudWorkplaceId !== undefined)
    row.cloudWorkplaceId = patch.cloudWorkplaceId ?? undefined;
  if (patch.cloudAccountUserId !== undefined)
    row.cloudAccountUserId = patch.cloudAccountUserId ?? undefined;
  if (patch.pendingPublishId !== undefined)
    row.pendingPublishId = patch.pendingPublishId ?? undefined;
  if (patch.pendingPublishId === null) row.pendingPublishSnapshotJson = undefined;
  else if (patch.pendingPublishSnapshotJson !== undefined)
    row.pendingPublishSnapshotJson = patch.pendingPublishSnapshotJson ?? undefined;
  if (patch.syncMode !== undefined) row.syncMode = patch.syncMode;
  if (patch.lastAcceptedCheckpoint !== undefined)
    row.lastAcceptedCheckpoint = patch.lastAcceptedCheckpoint;
  if (patch.lastSyncedAt !== undefined) row.lastSyncedAt = patch.lastSyncedAt ?? undefined;
  if (patch.lastSyncError !== undefined) row.lastSyncError = patch.lastSyncError ?? undefined;
  if (patch.syncPausedReason !== undefined)
    row.syncPausedReason = patch.syncPausedReason ?? undefined;
  if (patch.cloudDeletionExpiresAt !== undefined)
    row.cloudDeletionExpiresAt = patch.cloudDeletionExpiresAt ?? undefined;
}

export class WorkplaceSyncStateRepository {
  private readonly cloudLinkListeners = new Set<(workplaceId: WorkplaceId) => void>();

  subscribeToCommittedCloudLinks(listener: (workplaceId: WorkplaceId) => void): () => void {
    this.cloudLinkListeners.add(listener);
    return () => this.cloudLinkListeners.delete(listener);
  }

  notifyCloudLinked(workplaceId: WorkplaceId): void {
    for (const listener of [...this.cloudLinkListeners]) listener(workplaceId);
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

  async pauseRemovedInstallation(accountId: string): Promise<void> {
    await database.write(async () => {
      const rows = await states()
        .query(
          Q.where('cloud_account_user_id', accountId),
          Q.where('cloud_workplace_id', Q.notEq(null)),
        )
        .fetch();
      const affected = rows.filter(
        row => !row.syncPausedReason || row.syncPausedReason === 'auth_required',
      );
      if (affected.length)
        await database.batch(
          affected.map(row =>
            row.prepareUpdate(record => {
              record.syncPausedReason = 'installation_revoked';
            }),
          ),
        );
    });
  }

  async resumeAllowedInstallation(accountId: string): Promise<boolean> {
    const paused = states().query(
      Q.where('cloud_account_user_id', accountId),
      Q.where('sync_paused_reason', 'installation_revoked'),
    );
    if (!(await paused.fetchCount())) return false;
    return database.write(async () => {
      const rows = await paused.fetch();
      await database.batch(
        rows.map(row =>
          row.prepareUpdate(record => {
            record.syncPausedReason = undefined;
          }),
        ),
      );
      return rows.length > 0;
    });
  }

  async listOutboxCaptureWorkplaceIds(): Promise<Set<WorkplaceId>> {
    const rows = await states()
      .query(Q.where('cloud_workplace_id', Q.notEq(null)))
      .fetch();
    return new Set(rows.map(row => row.workplaceId));
  }

  observeState(id: WorkplaceId): Observable<WorkplaceSyncStateRecord | null> {
    validateWorkplaceId(id);
    return states()
      .query(Q.where('workplace_id', id))
      .observeWithColumns([
        'cloud_workplace_id',
        'cloud_account_user_id',
        'sync_mode',
        'last_accepted_checkpoint',
        'last_synced_at',
        'last_sync_error',
        'sync_paused_reason',
        'cloud_deletion_expires_at',
        'pending_publish_id',
        'updated_at',
      ])
      .pipe(map(rows => (rows[0] ? stateRecord(rows[0]) : null)));
  }

  observeAllStates(): Observable<WorkplaceSyncStateRecord[]> {
    return states()
      .query()
      .observeWithColumns([
        'cloud_workplace_id',
        'cloud_account_user_id',
        'sync_mode',
        'last_accepted_checkpoint',
        'last_synced_at',
        'last_sync_error',
        'sync_paused_reason',
        'cloud_deletion_expires_at',
        'pending_publish_id',
        'updated_at',
      ])
      .pipe(map(rows => rows.map(stateRecord)));
  }

  private prepareState(
    id: WorkplaceId,
    row: WorkplaceSyncState | undefined,
    patch: WorkplaceSyncStatePatch,
    allowCheckpointReset = false,
  ): WorkplaceSyncState {
    if (
      patch.lastAcceptedCheckpoint !== undefined &&
      (!Number.isSafeInteger(patch.lastAcceptedCheckpoint) || patch.lastAcceptedCheckpoint < 0)
    ) {
      throw new Error('Invalid sync checkpoint');
    }
    if (
      !allowCheckpointReset &&
      row &&
      patch.lastAcceptedCheckpoint !== undefined &&
      patch.lastAcceptedCheckpoint < row.lastAcceptedCheckpoint
    ) {
      throw new Error('Sync checkpoint cannot regress');
    }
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

  async upsertState(
    id: WorkplaceId,
    patch: WorkplaceSyncStatePatch,
  ): Promise<WorkplaceSyncStateRecord> {
    return database.write(async () => {
      const row = this.prepareState(id, await this.findRow(id), patch);
      await database.batch(row);
      return stateRecord(row);
    });
  }

  /** Assigns a legacy owner only when the exact cloud link is still unknown. */
  async assignVerifiedOwnerIfUnknown(
    id: WorkplaceId,
    expectedCloudWorkplaceId: string,
    userId: string,
    isStillCurrent: () => boolean,
  ): Promise<boolean> {
    return database.write(async () => {
      const row = await this.findRow(id);
      if (
        !row ||
        row.cloudWorkplaceId !== expectedCloudWorkplaceId ||
        row.cloudAccountUserId ||
        !isStillCurrent()
      )
        return false;
      await database.batch(
        row.prepareUpdate(record => {
          record.cloudAccountUserId = userId;
        }),
      );
      return true;
    });
  }

  async recordPendingPublishError(
    id: WorkplaceId,
    errorMessage: string,
    expected?: { pendingPublishId?: string },
  ): Promise<boolean> {
    return database.write(async () => {
      const row = await this.findRow(id);
      if (!row || (expected && row.pendingPublishId !== expected.pendingPublishId)) return false;
      await database.batch(
        row.prepareUpdate(record => {
          record.lastSyncError = errorMessage;
        }),
      );
      return true;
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
    mode: 'upsert' | 'replace',
  ): Promise<() => Model[]> {
    validateWorkplaceId(id);
    const entries = Object.entries(values).flatMap(([raw, value]) =>
      Number.isSafeInteger(value) && value >= 1 ? [{ key: parseRecordKey(raw), value }] : [],
    );
    if (mode === 'upsert' && entries.length === 0) return () => [];
    const rows =
      mode === 'replace'
        ? await revisions().query(Q.where('workplace_id', id)).fetch()
        : await revisions()
            .query(
              Q.where('workplace_id', id),
              Q.where('aggregate_key', Q.oneOf(entries.map(entry => entry.key))),
            )
            .fetch();
    const existing = new Map(rows.map(row => [row.aggregateKey, row]));
    const nextKeys = new Set<string>(entries.map(entry => entry.key));
    return () => {
      const upserts = entries.map(({ key, value }) => {
        const row = existing.get(key);
        return row
          ? row.prepareUpdate(record => {
              record.revision = mode === 'replace' ? value : Math.max(record.revision, value);
            })
          : revisions().prepareCreate(record => {
              record._raw.id = `${id}:${key}`;
              record.workplaceId = id;
              record.aggregateKey = key;
              record.revision = value;
            });
      });
      if (mode === 'upsert') return upserts;
      return [
        ...rows
          .filter(row => !nextKeys.has(row.aggregateKey))
          .map(row => row.prepareDestroyPermanently()),
        ...upserts,
      ];
    };
  }

  prepareEntityRevisionUpserts(id: WorkplaceId, values: Readonly<Record<string, number>>) {
    return this.prepareEntityRevisionChanges(id, values, 'upsert');
  }

  prepareClearEntityRevisions(id: WorkplaceId) {
    return this.prepareEntityRevisionChanges(id, {}, 'replace');
  }

  async prepareBeginPendingPublish(
    id: WorkplaceId,
    pendingPublishId: string,
    pendingPublishSnapshotJson: string,
    cloudAccountUserId: string,
  ) {
    const [prepareRevisionOps, existing] = await Promise.all([
      this.prepareClearEntityRevisions(id),
      this.findRow(id),
    ]);
    return {
      prepareRevisionOps,
      prepareStateOp: () =>
        this.prepareState(id, existing, {
          pendingPublishId,
          cloudAccountUserId,
          lastSyncError: null,
          pendingPublishSnapshotJson,
        }),
    };
  }

  async prepareCommitPublishedState(
    id: WorkplaceId,
    expected: { pendingPublishId: string; cloudAccountUserId: string },
    values: Readonly<Record<string, number>>,
    checkpoint: number,
    patch: WorkplaceSyncStatePatch,
  ): Promise<
    | { status: 'ready'; prepareRevisionOps: () => Model[]; prepareStateOp: () => Model }
    | { status: 'aborted' }
  > {
    const existing = await this.findRow(id);
    if (
      !existing ||
      existing.pendingPublishId !== expected.pendingPublishId ||
      existing.cloudAccountUserId !== expected.cloudAccountUserId ||
      existing.cloudWorkplaceId
    )
      return { status: 'aborted' };
    const prepareRevisionOps = await this.prepareEntityRevisionChanges(id, values, 'replace');
    return {
      status: 'ready',
      prepareRevisionOps,
      prepareStateOp: () =>
        this.prepareState(
          id,
          existing,
          {
            ...patch,
            cloudWorkplaceId: expected.pendingPublishId,
            pendingPublishId: null,
            lastAcceptedCheckpoint: checkpoint,
          },
          true,
        ),
    };
  }

  async prepareAbortPendingPublishState(id: WorkplaceId, pendingPublishId: string) {
    const existing = await this.findRow(id);
    if (!existing || existing.cloudWorkplaceId || existing.pendingPublishId !== pendingPublishId)
      return null;
    return {
      prepareStateOp: () =>
        this.prepareState(id, existing, {
          pendingPublishId: null,
          cloudAccountUserId: null,
        }),
    };
  }

  async prepareDownloadedState(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    patch: WorkplaceSyncStatePatch,
  ) {
    const [prepareRevisionOps, existing] = await Promise.all([
      this.prepareEntityRevisionUpserts(id, values),
      this.findRow(id),
    ]);
    return {
      prepareRevisionOps,
      prepareStateOp: () => this.prepareState(id, existing, patch),
    };
  }

  async prepareAcceptedState(
    id: WorkplaceId,
    values: Readonly<Record<string, number>>,
    patch?: WorkplaceSyncStatePatch,
  ): Promise<() => Model[]> {
    const [prepareRevisions, existing] = await Promise.all([
      this.prepareEntityRevisionUpserts(id, values),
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
}

export const workplaceSyncStateRepository = new WorkplaceSyncStateRepository();
