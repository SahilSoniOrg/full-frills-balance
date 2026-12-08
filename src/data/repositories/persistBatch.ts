import { database } from '@/src/data/database/Database';
import { Model } from '@nozbe/watermelondb';

/** Result of a prepared-model batch with a source-supported durability signal. */
export interface PreparedBatchResult {
  /**
   * True once WatermelonDB's `adapter.batch` resolved.
   * Per Database.batch: SQLite commits in adapter.batch, then cache apply +
   * `_notify` run in the same promise. A rejected `database.batch` after this
   * flag is set is a post-commit notification/cache failure — not safe to rewind.
   */
  adapterCommitted: boolean;
}

const ADAPTER_COMMITTED = 'adapterCommitted' as const;

/**
 * True when a thrown value is known to follow a successful adapter.batch.
 * Used when `database.batch` rejects after SQLite commit (e.g. observer throw).
 */
export function didAdapterCommit(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { [ADAPTER_COMMITTED]?: unknown })[ADAPTER_COMMITTED] === true;
}

/**
 * Prefer tagging the original throw. When that is impossible (primitives, null,
 * frozen/nonextensible objects, defineProperty failure), wrap once and keep the
 * original as `cause` so callers still see a durable-commit signal.
 */
function signalAdapterCommitted(error: unknown): unknown {
  if (error && typeof error === 'object') {
    try {
      Object.defineProperty(error, ADAPTER_COMMITTED, {
        value: true,
        enumerable: false,
        configurable: true,
      });
      return error;
    } catch {
      // Fall through to a wrapper that still carries the commit signal.
    }
  }

  const wrapped = new Error(
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Post-commit batch failure',
  );
  if (error instanceof Error) {
    wrapped.name = error.name;
    if (error.stack) wrapped.stack = error.stack;
  }
  Object.defineProperty(wrapped, ADAPTER_COMMITTED, {
    value: true,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(wrapped, 'cause', {
    value: error,
    enumerable: false,
    configurable: true,
  });
  return wrapped;
}

/**
 * Persist prepared models in one Watermelon `database.batch`, observing the
 * adapter commit boundary from WatermelonDB's Database.batch implementation:
 * `adapter.batch` is the durable SQLite write; cache + subscriber notify follow.
 *
 * `onAdapterCommitted` fires as soon as adapter.batch resolves (before cache /
 * notify), so session-owned state can refuse rewind even when the thrown value
 * cannot be tagged.
 */
export async function batchPreparedModels(
  operations: readonly Model[],
  onAdapterCommitted?: () => void,
): Promise<PreparedBatchResult> {
  if (operations.length === 0) {
    onAdapterCommitted?.();
    return { adapterCommitted: true };
  }

  const adapter = database.adapter;
  const originalBatch = adapter.batch;
  let adapterCommitted = false;

  adapter.batch = function batchWithCommitSignal(
    this: typeof adapter,
    ...args: Parameters<typeof originalBatch>
  ): ReturnType<typeof originalBatch> {
    return originalBatch.apply(this, args).then(result => {
      // Durable boundary: underlying SQLite exclusive transaction has committed.
      adapterCommitted = true;
      onAdapterCommitted?.();
      return result;
    });
  };

  try {
    await database.batch(operations as Model[]);
    return { adapterCommitted: true };
  } catch (error) {
    if (adapterCommitted) {
      throw signalAdapterCommitted(error);
    }
    throw error;
  } finally {
    adapter.batch = originalBatch;
  }
}

/**
 * One writer for database batch operations. The factory runs synchronously inside
 * `database.write` to avoid premature `prepareUpdate` diagnostic errors during concurrent queue waits.
 *
 * `afterBatch` runs after the write promise resolves successfully (rebuild enqueue).
 * Callers must run MMKV/analytics after this promise resolves so a thrown write cannot
 * ack an uncommitted mutation. If `database.batch` rejects after adapter commit,
 * `afterBatch` does not run — treat that as an ambiguous post-commit failure.
 */
export async function persistBatch(
  opsFactory: () => Model[] | readonly Model[],
  afterBatch?: () => void,
): Promise<void> {
  const didPersist = await database.write(async () => {
    const ops = opsFactory();
    if (!ops || ops.length === 0) return false;
    const { adapterCommitted } = await batchPreparedModels(ops as Model[]);
    return adapterCommitted;
  });

  if (didPersist) afterBatch?.();
}
