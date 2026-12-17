import { stableDigest } from '@/src/utils/stableDigest';
import { database } from '@/src/data/database/Database';
import Collection from '@nozbe/watermelondb/Collection';
import Model from '@nozbe/watermelondb/Model';
import { Q } from '@nozbe/watermelondb';
import { getRawAdapter } from '../database/DatabaseUtils';
import { logger } from '@/src/services/observability/logger';
import { WorkplaceId } from '@/src/types/ids';
import { syncWatermelonWorkplaceCache } from '@/src/data/database/WatermelonWorkplaceCacheBridge';

export class DatabaseRepository {
  private getCollection<T extends Model = Model>(tableName: string): Collection<T> | undefined {
    try {
      return database.collections.get<T>(tableName);
    } catch {
      return undefined;
    }
  }

  /**
   * Raw SQL mutations bypass WatermelonDB's RecordCache. Keep JS models aligned so
   * subsequent `find()` / workplace-scoped checks do not see stale workplace_id values.
   */
  async resetDatabase(): Promise<void> {
    // unsafeResetDatabase MUST be wrapped in a write() block (Writer)
    await database.write(async () => {
      // Manual purge of workplaces as a safety measure before full reset
      try {
        const workplaces = await database.collections.get('workplaces').query().fetch();
        if (workplaces.length > 0) {
          await database.batch(workplaces.map(w => w.prepareDestroyPermanently()));
        }
      } catch (err) {
        logger.error('[DatabaseRepository] Pre-reset workplace purge failed', err);
      }

      await database.unsafeResetDatabase();
    });
  }

  async cleanupDeletedRecords(tables: string[]): Promise<number> {
    let totalDeleted = 0;
    await database.write(async () => {
      // Parallelize fetching of deleted records across tables
      const results = await Promise.all(
        tables.map(async table => {
          const deletedRecords =
            (await this.getCollection(table)
              ?.query(Q.where('deleted_at', Q.notEq(null)))
              .fetch()) || [];
          return { table, deletedRecords };
        }),
      );

      const batchOps: Model[] = [];
      for (const { deletedRecords } of results) {
        const purgeable = deletedRecords.filter(record => record._raw._status === 'synced');
        totalDeleted += purgeable.length;
        if (purgeable.length > 0) {
          batchOps.push(...purgeable.map(record => record.prepareDestroyPermanently()));
        }
      }

      if (batchOps.length > 0) {
        await database.batch(batchOps);
      }
    });
    return totalDeleted;
  }

  async purgeWorkplaceData(workplaceId: WorkplaceId, tables: string[]): Promise<void> {
    await database.write(async () => {
      // 1. Try high-performance raw SQL delete first (O(Tables) vs O(Records))
      // This ensures all records (including soft-deleted ones hidden from ORM) are purged.
      const adapter = getRawAdapter(database);
      if (adapter && typeof adapter.queryRaw === 'function') {
        // Sequentially execute raw SQL deletes to avoid SQLITE_BUSY locks
        for (const table of tables) {
          try {
            await adapter.queryRaw(`DELETE FROM ${table} WHERE workplace_id = ?`, [workplaceId]);
          } catch (err) {
            // Ignore "no such table" errors during reset - common after migrations
            const errorMsg = String(err);
            if (!errorMsg.includes('no such table')) {
              logger.error(`[DatabaseRepository] Failed to purge table ${table}`, err);
              throw err;
            }
          }
        }
        syncWatermelonWorkplaceCache(
          tables.map(table => this.getCollection(table)).filter(Boolean) as Collection<Model>[],
          {
            deletedWorkplaceId: workplaceId,
          },
        );
        logger.info(
          `[DatabaseRepository] Purged ${tables.length} tables for workplace ${workplaceId} using raw SQL.`,
        );
        return;
      }

      // 2. Fallback to ORM loop (slower, but works in all environments)
      logger.warn(
        '[DatabaseRepository] purgeWorkplaceData falling back to ORM loop. Performance and integrity risk.',
      );

      // Parallelize fetching of records to be purged
      const results = await Promise.all(
        tables.map(async table => {
          const records = await this.getCollection(table)
            ?.query(Q.where('workplace_id', workplaceId))
            .fetch();
          return records || [];
        }),
      );

      const batchOps = results.flat().map(record => record.prepareDestroyPermanently());

      if (batchOps.length > 0) {
        await database.batch(batchOps);
      }
    });
  }

  async captureWorkplaceRemovalFingerprint(
    workplaceId: WorkplaceId,
    tables: readonly string[],
  ): Promise<string> {
    const workplaces = this.getCollection('workplaces');
    if (!workplaces) throw new Error('Cannot inspect Space before removal');
    const workplace = await workplaces.find(workplaceId);
    const adapter = getRawAdapter(database);
    const scoped = await Promise.all(
      tables.map(async table => {
        const collection = this.getCollection(table);
        if (!collection || !/^[a-z][a-z0-9_]*$/.test(table))
          throw new Error(`Cannot inspect ${table} before removal`);
        if (adapter?.executeRawBatch) {
          // Match the raw DELETE, including Watermelon tombstones. Page by primary key
          // so a large Space does not require materializing every model at once.
          let after = '';
          let digest = stableDigest(table);
          for (;;) {
            const result = await adapter.queryRaw(
              `SELECT * FROM ${table} WHERE workplace_id = ? AND id > ? ORDER BY id LIMIT 500`,
              [workplaceId, after],
            );
            const rows = Array.isArray(result)
              ? result
              : result && typeof result === 'object' && 'rows' in result
                ? Reflect.get(result, 'rows')
                : null;
            if (!Array.isArray(rows)) throw new Error(`Cannot inspect ${table} before removal`);
            for (const row of rows) {
              if (
                !row ||
                typeof row !== 'object' ||
                typeof row.id !== 'string' ||
                row.id <= after
              ) {
                throw new Error(`Cannot inspect ${table} before removal`);
              }
              after = row.id;
            }
            digest = stableDigest(JSON.stringify([digest, rows]));
            if (rows.length < 500) return digest;
          }
        }
        const rows = await collection.query(Q.where('workplace_id', workplaceId)).fetch();
        return stableDigest(
          JSON.stringify(rows.map(row => stableDigest(JSON.stringify(row._raw))).sort()),
        );
      }),
    );
    return stableDigest(
      JSON.stringify({ workplace: stableDigest(JSON.stringify(workplace._raw)), scoped }),
    );
  }

  private async assertReviewedWorkplace(
    workplaceId: WorkplaceId,
    tables: readonly string[],
    expected?: string,
  ) {
    if (
      expected !== undefined &&
      (await this.captureWorkplaceRemovalFingerprint(workplaceId, tables)) !== expected
    ) {
      throw new Error('Space data changed. Review removal again.');
    }
  }

  /**
   * Removes a workplace shell and every scoped row in the same database write.
   * Callers can safely rerun this after a failed pointer repair: the operation
   * is a no-op when the shell is already gone.
   */
  async destroyWorkplace(
    workplaceId: WorkplaceId,
    tables: readonly string[],
    expectedFingerprint?: string,
  ): Promise<void> {
    const adapter = getRawAdapter(database);
    if (adapter?.executeRawBatch) {
      const executeRawBatch = adapter.executeRawBatch;
      await database.write(async () => {
        await this.assertReviewedWorkplace(workplaceId, tables, expectedFingerprint);
        await executeRawBatch([
          ...tables.map(
            table =>
              [`DELETE FROM ${table} WHERE workplace_id = ?`, [workplaceId]] as [string, string[]],
          ),
          ['DELETE FROM workplaces WHERE id = ?', [workplaceId]],
        ]);
        syncWatermelonWorkplaceCache(
          tables.map(table => this.getCollection(table)).filter(Boolean) as Collection<Model>[],
          { deletedWorkplaceId: workplaceId },
        );
        syncWatermelonWorkplaceCache(
          [this.getCollection('workplaces')].filter(Boolean) as Collection<Model>[],
          { deletedRecordId: workplaceId },
        );
      });
      return;
    }

    await database.write(async () => {
      await this.assertReviewedWorkplace(workplaceId, tables, expectedFingerprint);
      const batchOps: Model[] = [];
      for (const table of tables) {
        const records = await this.getCollection(table)
          ?.query(Q.where('workplace_id', workplaceId))
          .fetch();
        batchOps.push(...(records || []).map(record => record.prepareDestroyPermanently()));
      }
      const workplaces = this.getCollection('workplaces');
      const workplace = await workplaces?.find(workplaceId).catch(() => undefined);
      if (workplace) batchOps.push(workplace.prepareDestroyPermanently());
      if (batchOps.length > 0) await database.batch(batchOps);
    });
  }
}

export const databaseRepository = new DatabaseRepository();
