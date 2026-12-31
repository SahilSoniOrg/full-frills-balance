import { Database } from '@nozbe/watermelondb';

export type RawSqlArg = string | number | boolean | null;

/** Named seam for Watermelon raw SQL. Callers must not reach private adapter internals. */
export interface RawSqlAdapter {
  queryRaw: (sql: string, args: RawSqlArg[]) => Promise<unknown>;
  executeRawBatch?: (statements: [string, RawSqlArg[]][]) => Promise<void>;
}

interface WatermelonJsiDispatcher {
  _db?: {
    unsafeQueryRaw?: (sql: string, args: RawSqlArg[]) => Promise<unknown>;
  };
}

interface WatermelonPrivateAdapter {
  underlyingAdapter?: WatermelonPrivateAdapter;
  _dispatcher?: WatermelonJsiDispatcher;
}

/**
 * Utility to safely access the underlying raw SQL adapter for WatermelonDB.
 */
export function getRawAdapter(database: Database): RawSqlAdapter | null {
  const adapter = database.adapter as WatermelonPrivateAdapter;
  const underlying = adapter.underlyingAdapter || adapter;
  const dispatcher = underlying?._dispatcher;
  const db = dispatcher?._db;

  if (db && typeof db.unsafeQueryRaw === 'function') {
    const unsafeQueryRaw = db.unsafeQueryRaw;
    const rawAdapter: RawSqlAdapter = {
      queryRaw: async (sql: string, args: RawSqlArg[]) => {
        return unsafeQueryRaw(sql, args);
      },
    };
    const execute = (
      database.adapter as unknown as {
        unsafeExecute?: (operations: { sqls: [string, RawSqlArg[]][] }) => Promise<void>;
      }
    ).unsafeExecute;
    if (execute) {
      rawAdapter.executeRawBatch = async (statements: [string, RawSqlArg[]][]) => {
        await execute.call(database.adapter, { sqls: statements });
      };
    }
    return rawAdapter;
  }

  return null;
}

interface LokiPersistenceDatabase {
  saveDatabase?: (callback: (err?: unknown) => void) => void;
}

interface LokiPrivateAdapter {
  _driver?: { loki?: LokiPersistenceDatabase };
  constructor?: { adapterType?: string };
}

function toPersistenceError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === 'object' && 'target' in error) {
    const target = Reflect.get(error, 'target');
    if (target && typeof target === 'object' && 'error' in target) {
      const targetError = Reflect.get(target, 'error');
      if (targetError instanceof Error) return targetError;
      if (targetError != null) {
        return new Error(`Database persistence failed: ${String(targetError)}`);
      }
    }
  }
  return new Error(
    error == null ? 'Database persistence failed' : `Database persistence failed: ${String(error)}`,
  );
}

/**
 * Waits for LokiJS to flush committed in-memory writes to its persistence adapter.
 * No-op for adapters that commit durably inside each write transaction (e.g. native SQLite).
 */
export function flushDatabasePersistence(database: Database): Promise<void> {
  const adapter = database.adapter as WatermelonPrivateAdapter & LokiPrivateAdapter;
  const underlying = (adapter.underlyingAdapter || adapter) as LokiPrivateAdapter;
  const adapterType = underlying?.constructor?.adapterType;
  const loki = underlying?._driver?.loki;

  if (adapterType !== 'loki' && !loki) return Promise.resolve();
  const saveDatabase = loki?.saveDatabase;
  if (!loki || typeof saveDatabase !== 'function') {
    return Promise.reject(new Error('LokiJS persistence is unavailable'));
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const settle = (err?: unknown) => {
      if (settled) return;
      settled = true;
      if (err !== undefined && err !== null) reject(toPersistenceError(err));
      else resolve();
    };
    try {
      saveDatabase.call(loki, settle);
    } catch (error) {
      settle(error);
    }
  });
}

/** Normalize JSI array results and SQLite `{ rows }` payloads. */
export function rowsFromQueryRaw(result: unknown): unknown[] {
  if (Array.isArray(result)) return result;
  if (result && typeof result === 'object' && 'rows' in result) {
    const rows = Reflect.get(result, 'rows');
    if (Array.isArray(rows)) return rows;
  }
  return [];
}
