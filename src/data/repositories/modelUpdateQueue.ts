import { Model } from '@nozbe/watermelondb';

type EditableModel = Model & {
  _isEditing: boolean;
  _raw: Record<string, unknown>;
  _preparedState: string | null;
  updatedAt?: unknown;
};

export interface DeferredModelUpdate {
  model: Model;
  /** Composed field writers applied in memory during expand. */
  updater: (model: Model) => void;
  /** Value after expand-time writers, restored after prepareUpdate's auto-touch. */
  updatedAt: unknown;
  rawSnapshot: Record<string, unknown>;
}

interface ExpandContext {
  byModel: Map<Model, DeferredModelUpdate>;
  deferred: DeferredModelUpdate[];
}

/**
 * Snapshots cached models before prepareUpdate / destroy / markAsDeleted (and before
 * direct `_raw` tweaks) so a failed pre-commit path can restore memory to match SQLite.
 * Owned by one accounting write session; capture is bound only around synchronous
 * prepare windows so awaits cannot pull unrelated helper callers into this map.
 */
export interface PreparedRecoveryContext {
  snapshots: Map<Model, Record<string, unknown>>;
}

/**
 * Active only while accounting factories expand. Kept module-local (not a
 * prototype patch) so settings/outbox helpers outside expand prepare normally.
 */
let expandContext: ExpandContext | null = null;

/**
 * Bound only inside `capturingPreparedModels` (sync). Never left set across awaits,
 * so independent prepare helpers that run while a writer is parked on I/O cannot
 * land in another session's recovery map and get rolled back with it.
 */
let activeCapture: PreparedRecoveryContext | null = null;

function asEditable(model: Model): EditableModel {
  return model as EditableModel;
}

function snapshotRaw(model: EditableModel): Record<string, unknown> {
  return { ...model._raw };
}

function restoreRaw(model: EditableModel, snapshot: Record<string, unknown>): void {
  const raw = model._raw;
  for (const key of Object.keys(raw)) {
    if (!(key in snapshot)) delete raw[key];
  }
  Object.assign(raw, snapshot);
}

function applyEditing<T extends Model>(model: T, updater: (record: T) => void): void {
  const record = asEditable(model);
  record._isEditing = true;
  try {
    updater(model);
  } finally {
    record._isEditing = false;
  }
}

/** Create a session-owned recovery bag; pair with `capturingPreparedModels` for prepares. */
export function createPreparedRecoveryContext(): PreparedRecoveryContext {
  return { snapshots: new Map() };
}

/**
 * Remember pre-mutation `_raw` (includes `_status` / `_changed`) for a cached model.
 * No-op outside an active capture window, for creates, or when a snapshot already exists.
 */
export function capturePreparedModelSnapshot(model: Model): void {
  if (!activeCapture) return;
  if (activeCapture.snapshots.has(model)) return;
  const editable = asEditable(model);
  // Uncommitted creates are not in Collection cache; abandoning prepare is enough.
  if (editable._preparedState === 'create') return;
  activeCapture.snapshots.set(model, snapshotRaw(editable));
}

/**
 * Run synchronous prepare/expand work with capture bound to `context`.
 * Must not await — binding must not survive microtask boundaries used by unrelated callers.
 */
export function capturingPreparedModels<T>(context: PreparedRecoveryContext, work: () => T): T {
  if (activeCapture) {
    throw new Error('Nested prepared-model capture is not supported');
  }
  activeCapture = context;
  try {
    return work();
  } finally {
    activeCapture = null;
  }
}

/** Keep the first identity occurrence; later duplicates are dropped. */
export function dedupeModelsByIdentity(models: readonly Model[]): Model[] {
  const unique: Model[] = [];
  const seen = new Set<Model>();
  for (const model of models) {
    if (seen.has(model)) continue;
    seen.add(model);
    unique.push(model);
  }
  return unique;
}

/**
 * Stage a model update for the active accounting expand, or prepare immediately when
 * called outside expand (settings/outbox helpers that already run just before batch).
 *
 * During expand, writers run in memory via `_isEditing` so sibling factories and the
 * sync-preview dirty-key pass see foreign-key changes, without `prepareUpdate` yet.
 * Multiple queues for the same model are coalesced into one later prepare.
 */
export function queueModelUpdate<T extends Model>(model: T, updater: (record: T) => void): T {
  if (!expandContext) {
    capturePreparedModelSnapshot(model);
    return model.prepareUpdate(record => updater(record as T));
  }

  const existing = expandContext.byModel.get(model);
  if (existing) {
    const previous = existing.updater;
    existing.updater = record => {
      previous(record);
      updater(record as T);
    };
    applyEditing(model, updater);
    existing.updatedAt = asEditable(model).updatedAt;
    return model;
  }

  // Register the snapshot before the updater runs so expand-catch restore works
  // even when the first writer mutates `_raw` and then throws.
  capturePreparedModelSnapshot(model);
  const entry: DeferredModelUpdate = {
    model,
    updater: updater as (model: Model) => void,
    updatedAt: asEditable(model).updatedAt,
    rawSnapshot: snapshotRaw(asEditable(model)),
  };
  expandContext.byModel.set(model, entry);
  expandContext.deferred.push(entry);
  applyEditing(model, updater);
  entry.updatedAt = asEditable(model).updatedAt;
  return model;
}

/** Snapshot then prepare a permanent destroy; recoverable while capture is active. */
export function queueModelDestroyPermanently<T extends Model>(model: T): T {
  capturePreparedModelSnapshot(model);
  return model.prepareDestroyPermanently();
}

/** Snapshot then prepare mark-as-deleted; recoverable while capture is active. */
export function queueModelMarkAsDeleted<T extends Model>(model: T): T {
  capturePreparedModelSnapshot(model);
  return model.prepareMarkAsDeleted();
}

/** Expand factories with queueModelUpdate capturing deferred prepares. */
export function runWithModelUpdateExpand<T>(work: () => T): {
  result: T;
  deferred: DeferredModelUpdate[];
} {
  if (expandContext) {
    throw new Error('Nested accounting model-update expand is not supported');
  }
  const deferred: DeferredModelUpdate[] = [];
  expandContext = { byModel: new Map(), deferred };
  try {
    const result = work();
    return { result, deferred };
  } catch (error) {
    restoreDeferredModelSnapshots(deferred);
    throw error;
  } finally {
    expandContext = null;
  }
}

/**
 * Undo expand-time `_isEditing` / prepareUpdate mutations when sibling reads,
 * prepare, encode, or batch fail before a durable commit.
 */
export function restoreDeferredModelSnapshots(deferred: readonly DeferredModelUpdate[]): void {
  for (const update of deferred) {
    const model = asEditable(update.model);
    model._preparedState = null;
    restoreRaw(model, update.rawSnapshot);
  }
}

/**
 * Drop leftover prepare flags on models that still look pending after a failed
 * pre-commit path. Safe for creates (never cached). Prefer
 * `recoverFailedPreparedModels` when snapshots may exist.
 */
export function abandonPreparedModels(operations: readonly Model[]): void {
  for (const model of operations) {
    const editable = asEditable(model);
    if (editable._preparedState) editable._preparedState = null;
  }
}

/**
 * Restore every cached model touched during prepare/expand for this recovery
 * context, then clear leftover prepare flags (including creates). Pass
 * `expanded.operations` when the final operations list was never built
 * (e.g. sync pre-load failed).
 *
 * Does not invent recovery for models mutated without a snapshot outside this
 * module's helpers — those call sites must use the queue/capture helpers inside
 * `capturingPreparedModels`.
 */
export function recoverFailedPreparedModels(
  recovery: PreparedRecoveryContext | null | undefined,
  deferred: readonly DeferredModelUpdate[],
  operations: readonly Model[] | null | undefined,
): void {
  const restored = new Set<Model>();
  restoreDeferredModelSnapshots(deferred);
  for (const update of deferred) restored.add(update.model);

  const snapshots = recovery?.snapshots;
  if (snapshots) {
    for (const [model, snapshot] of snapshots) {
      if (restored.has(model)) continue;
      const editable = asEditable(model);
      editable._preparedState = null;
      restoreRaw(editable, snapshot);
      restored.add(model);
    }
  }

  if (!operations) return;
  for (const model of operations) {
    if (restored.has(model)) continue;
    const editable = asEditable(model);
    if (editable._preparedState) editable._preparedState = null;
  }
}

/**
 * One prepareUpdate per coalesced model after sibling reads. Fields were already
 * written during expand; this marks pending changes and restores captured timestamps.
 * Operations are deduped by identity so coalesced factory returns cannot appear twice
 * in `database.batch` (which clears `_preparedState` on the first sighting).
 */
export function prepareDeferredModelUpdates(
  operations: readonly Model[],
  deferred: readonly DeferredModelUpdate[],
): Model[] {
  const prepared = dedupeModelsByIdentity(operations);
  const included = new Set(prepared);
  for (const update of deferred) {
    const model = asEditable(update.model);
    if (!model._preparedState) {
      // prepareUpdate mutates sync metadata (_status/_changed) and updated_at;
      // expand already captured the pre-image via capturePreparedModelSnapshot.
      const updatedAt = update.updatedAt;
      update.model.prepareUpdate(() => {
        if (updatedAt === undefined) return;
        const raw = model._raw;
        if (!('updated_at' in raw)) return;
        raw.updated_at = updatedAt instanceof Date ? updatedAt.getTime() : updatedAt;
      });
    }
    if (!included.has(update.model)) {
      prepared.push(update.model);
      included.add(update.model);
    }
  }
  return prepared;
}
