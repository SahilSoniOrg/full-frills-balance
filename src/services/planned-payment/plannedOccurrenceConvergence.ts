import {
  calculateNextOccurrence,
  normalizeToStartOfDay,
  type PlannedPaymentRecurrenceRule,
} from '@/src/services/planned-payment/plannedPaymentRecurrence';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  type SyncActionId,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncOutboxActionRecord,
} from '@/src/services/sync/outboxContracts';
import { JournalStatus, PlannedPaymentStatus, type TransactionType } from '@/src/types/enums';
import type { AccountId, JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';

export interface ComparableTransactionLine {
  journalId?: string;
  accountId: AccountId | string;
  transactionType: TransactionType | string;
  amount: number;
  currencyCode: string;
  exchangeRate?: number | null;
  deletedAt?: number | null;
}

export interface PlannedPaymentCursorState extends PlannedPaymentRecurrenceRule {
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  endDate?: number | null;
}

export interface CursorReconciliationResult {
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  changed: boolean;
}

export interface RewrittenOutboxAction {
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: SyncAggregateKey[];
  dependencies: SyncAggregateKey[];
  baseRevisions: SyncBaseRevisions;
  prerequisiteActionIds: SyncActionId[];
  payload: Record<string, unknown>;
  auditEvents: SyncAuditEventPayload[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Extracts canonical occurrenceDay (normalized start of day) from explicitOccurrenceDay,
 * or metadataJson.originalPlannedDate, or journalDate when originalPlannedDate is absent.
 */
export function extractOccurrenceDay(
  journalDate: number,
  metadataJson?: string | null,
  explicitOccurrenceDay?: number | null,
): number {
  if (typeof explicitOccurrenceDay === 'number' && Number.isFinite(explicitOccurrenceDay)) {
    return normalizeToStartOfDay(explicitOccurrenceDay);
  }
  if (metadataJson) {
    try {
      const parsed: unknown = JSON.parse(metadataJson);
      if (isObject(parsed)) {
        const raw = parsed.originalPlannedDate;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          return normalizeToStartOfDay(raw);
        }
        if (typeof raw === 'string' && /^\d+$/.test(raw)) {
          return normalizeToStartOfDay(Number(raw));
        }
      }
    } catch {
      // Ignore malformed metadataJson and fall back to journalDate
    }
  }
  return normalizeToStartOfDay(journalDate);
}

/**
 * Builds the canonical occurrence identity key: (workplaceId, plannedPaymentId, occurrenceDay).
 * Distinct plannedPaymentIds never collide even when amount, accounts, and occurrenceDay match.
 */
export function buildOccurrenceIdentityKey(
  workplaceId: WorkplaceId,
  plannedPaymentId: PlannedPaymentId | string,
  occurrenceDay: number,
): string {
  return `${workplaceId}:${plannedPaymentId}:${occurrenceDay}`;
}

function normalizeLineSignature(line: ComparableTransactionLine): string {
  const amountNorm = Math.round(line.amount * 1_000_000) / 1_000_000;
  const fxNorm =
    line.exchangeRate === null || line.exchangeRate === undefined
      ? 'null'
      : String(Math.round(line.exchangeRate * 100_000_000) / 100_000_000);
  return `${line.accountId}|${line.transactionType}|${amountNorm.toFixed(6)}|${line.currencyCode}|${fxNorm}`;
}

/**
 * Compares two competing POSTED entries by currencyCode and the multiset of active
 * transaction lines by (accountId, transactionType, amount, currencyCode, exchangeRate).
 * Ignores line order and transaction IDs.
 */
export function arePostedFinancialEntriesEqual(
  leftCurrencyCode: string,
  leftTransactions: readonly ComparableTransactionLine[],
  rightCurrencyCode: string,
  rightTransactions: readonly ComparableTransactionLine[],
  options?: { leftJournalId?: string; rightJournalId?: string },
): boolean {
  if (leftCurrencyCode !== rightCurrencyCode) return false;

  const leftActive = leftTransactions.filter(
    line =>
      (line.deletedAt === null || line.deletedAt === undefined) &&
      (!options?.leftJournalId || line.journalId === options.leftJournalId),
  );
  const rightActive = rightTransactions.filter(
    line =>
      (line.deletedAt === null || line.deletedAt === undefined) &&
      (!options?.rightJournalId || line.journalId === options.rightJournalId),
  );

  if (leftActive.length < 2 || leftActive.length !== rightActive.length) {
    return false;
  }

  const counts = new Map<string, number>();
  for (const line of leftActive) {
    const sig = normalizeLineSignature(line);
    counts.set(sig, (counts.get(sig) ?? 0) + 1);
  }
  for (const line of rightActive) {
    const sig = normalizeLineSignature(line);
    const remaining = counts.get(sig);
    if (!remaining) return false;
    if (remaining === 1) counts.delete(sig);
    else counts.set(sig, remaining - 1);
  }
  return counts.size === 0;
}

/**
 * Merges non-conflicting evidence links (transactionCapture.sources and nullable evidence
 * projection fields) from an agreeing POSTED journal into the canonical journal's metadata.
 * Never duplicates sources, never includes email sources, and preserves originalPlannedDate.
 */
export function mergeNonConflictingJournalMetadata(
  canonical: SyncJournalMetadataPayload | null,
  incoming: SyncJournalMetadataPayload | null,
  canonicalJournalId: JournalId,
  occurrenceDay: number,
  nowMs = Date.now(),
): { merged: SyncJournalMetadataPayload | null; changed: boolean } {
  if (!incoming) {
    return { merged: canonical, changed: false };
  }

  let incomingParsed: Record<string, unknown> = {};
  if (incoming.metadataJson) {
    try {
      const raw: unknown = JSON.parse(incoming.metadataJson);
      if (isObject(raw)) incomingParsed = raw;
    } catch {
      incomingParsed = {};
    }
  }

  if (!canonical) {
    const nextJson: Record<string, unknown> = {
      ...incomingParsed,
      originalPlannedDate: occurrenceDay,
    };
    return {
      merged: {
        ...incoming,
        journalId: canonicalJournalId,
        metadataJson: JSON.stringify(nextJson),
        updatedAt: Math.max(incoming.updatedAt, nowMs),
      },
      changed: true,
    };
  }

  let canonicalParsed: Record<string, unknown> = {};
  if (canonical.metadataJson) {
    try {
      const raw: unknown = JSON.parse(canonical.metadataJson);
      if (isObject(raw)) canonicalParsed = raw;
    } catch {
      canonicalParsed = {};
    }
  }

  const canonicalCapture = isObject(canonicalParsed.transactionCapture)
    ? canonicalParsed.transactionCapture
    : null;
  const incomingCapture = isObject(incomingParsed.transactionCapture)
    ? incomingParsed.transactionCapture
    : null;

  const existingSources = Array.isArray(canonicalCapture?.sources)
    ? (canonicalCapture.sources as unknown[])
    : [];
  const incomingSources = Array.isArray(incomingCapture?.sources)
    ? (incomingCapture.sources as unknown[])
    : [];

  const seenSourceKeys = new Set<string>();
  const mergedSources: unknown[] = [];
  let changed = false;

  const sourceKey = (src: unknown): string => {
    if (!isObject(src)) return JSON.stringify(src);
    return `${String(src.channel ?? '')}:${String(src.sourceId ?? '')}:${String(src.fingerprint ?? '')}`;
  };

  for (const src of existingSources) {
    const key = sourceKey(src);
    if (!seenSourceKeys.has(key)) {
      seenSourceKeys.add(key);
      mergedSources.push(src);
    }
  }

  for (const src of incomingSources) {
    if (isObject(src) && src.channel === 'email') continue;
    const key = sourceKey(src);
    if (!seenSourceKeys.has(key)) {
      seenSourceKeys.add(key);
      mergedSources.push(src);
      changed = true;
    }
  }

  const importSource = canonical.importSource ?? incoming.importSource;
  const originalSmsId = canonical.originalSmsId ?? incoming.originalSmsId;
  const referenceNumber = canonical.referenceNumber ?? incoming.referenceNumber;
  const captureReviewState = canonical.captureReviewState ?? incoming.captureReviewState;
  const hasHistoricalSmsEvidence =
    canonical.hasHistoricalSmsEvidence ?? incoming.hasHistoricalSmsEvidence;

  if (
    importSource !== canonical.importSource ||
    originalSmsId !== canonical.originalSmsId ||
    referenceNumber !== canonical.referenceNumber ||
    captureReviewState !== canonical.captureReviewState ||
    hasHistoricalSmsEvidence !== canonical.hasHistoricalSmsEvidence
  ) {
    changed = true;
  }

  const mergedParsed: Record<string, unknown> = { ...canonicalParsed };
  if (mergedSources.length > 0) {
    if (canonicalCapture) {
      mergedParsed.transactionCapture = { ...canonicalCapture, sources: mergedSources };
    } else if (incomingCapture) {
      mergedParsed.transactionCapture = { ...incomingCapture, sources: mergedSources };
      changed = true;
    }
  }
  if (mergedParsed.originalPlannedDate === undefined) {
    mergedParsed.originalPlannedDate = occurrenceDay;
  }

  if (!changed) {
    return { merged: canonical, changed: false };
  }

  return {
    merged: {
      ...canonical,
      journalId: canonicalJournalId,
      importSource,
      originalSmsId,
      referenceNumber,
      captureReviewState,
      hasHistoricalSmsEvidence,
      metadataJson:
        Object.keys(mergedParsed).length > 0
          ? JSON.stringify(mergedParsed)
          : canonical.metadataJson,
      updatedAt: Math.max(canonical.updatedAt, nowMs),
    },
    changed: true,
  };
}

/**
 * Advances nextOccurrence monotonically only for accepted occurrence progress at the
 * current cursor. Never skips ungenerated occurrences, never regresses the cursor, and
 * applies COMPLETED when the accepted cursor passes endDate.
 */
export function reconcilePlannedPaymentCursor(
  current: PlannedPaymentCursorState,
  acceptedOccurrenceDay: number,
  proposedNextOccurrence?: number | null,
): CursorReconciliationResult {
  let nextOccurrence = current.nextOccurrence;
  let status = current.status;

  if (
    current.status === PlannedPaymentStatus.ACTIVE &&
    normalizeToStartOfDay(acceptedOccurrenceDay) === normalizeToStartOfDay(current.nextOccurrence)
  ) {
    const singleStepNext = calculateNextOccurrence(current.nextOccurrence, current);
    if (
      typeof proposedNextOccurrence === 'number' &&
      Number.isFinite(proposedNextOccurrence) &&
      proposedNextOccurrence > current.nextOccurrence
    ) {
      // Cap proposed cursor at the single schedule step so ungenerated occurrences are never skipped.
      nextOccurrence = Math.min(proposedNextOccurrence, singleStepNext);
    } else if (proposedNextOccurrence === undefined || proposedNextOccurrence === null) {
      nextOccurrence = singleStepNext;
    }

    if (
      typeof current.endDate === 'number' &&
      Number.isFinite(current.endDate) &&
      nextOccurrence > current.endDate
    ) {
      status = PlannedPaymentStatus.COMPLETED;
    }
  }

  return {
    nextOccurrence,
    status,
    changed: nextOccurrence !== current.nextOccurrence || status !== current.status,
  };
}

function replaceIdInRecord(
  obj: Record<string, unknown>,
  field: string,
  fromId: string,
  toId: string,
): boolean {
  if (obj[field] === fromId) {
    obj[field] = toId;
    return true;
  }
  return false;
}

/**
 * Rewrites a queued dependent outbox action so all references to a retired duplicate
 * local journal ID point to `canonicalJournalId`. Returns null if the action does not
 * reference `duplicateJournalId` or `convergedActionId`.
 */
export function rewriteOutboxActionJournalId(
  action: Pick<
    SyncOutboxActionRecord,
    | 'actionId'
    | 'kind'
    | 'primaryAggregateKey'
    | 'aggregateKeys'
    | 'dependencies'
    | 'baseRevisions'
    | 'prerequisiteActionIds'
    | 'payload'
    | 'auditEvents'
  >,
  duplicateJournalId: JournalId,
  canonicalJournalId: JournalId,
  options?: {
    canonicalRevision?: number;
    convergedActionId?: SyncActionId;
  },
): RewrittenOutboxAction | null {
  if (duplicateJournalId === canonicalJournalId) return null;

  const dupKey = formatSyncAggregateKey('journal', duplicateJournalId);
  const canonKey = formatSyncAggregateKey('journal', canonicalJournalId);
  let changed = false;

  const primaryAggregateKey =
    action.primaryAggregateKey === dupKey
      ? ((changed = true), canonKey)
      : action.primaryAggregateKey;

  const aggregateKeys = [
    ...new Set(
      action.aggregateKeys.map(key => {
        if (key === dupKey) {
          changed = true;
          return canonKey;
        }
        return key;
      }),
    ),
  ];

  const dependencies = [
    ...new Set(
      action.dependencies
        .map(key => {
          if (key === dupKey) {
            changed = true;
            return canonKey;
          }
          return key;
        })
        .filter(key => !aggregateKeys.includes(key)),
    ),
  ];

  const baseRevisions: SyncBaseRevisions = {};
  for (const [rawKey, rev] of Object.entries(action.baseRevisions)) {
    const key = parseSyncAggregateKey(rawKey);
    if (key === dupKey) {
      changed = true;
      baseRevisions[canonKey] =
        options?.canonicalRevision !== undefined ? options.canonicalRevision : rev;
    } else if (!(key in baseRevisions)) {
      baseRevisions[key] = rev;
    }
  }
  if (
    changed &&
    aggregateKeys.includes(canonKey) &&
    options?.canonicalRevision !== undefined &&
    baseRevisions[canonKey] === undefined
  ) {
    baseRevisions[canonKey] = options.canonicalRevision;
  }

  let prerequisiteActionIds = [...action.prerequisiteActionIds];
  if (
    options?.convergedActionId &&
    prerequisiteActionIds.includes(options.convergedActionId)
  ) {
    prerequisiteActionIds = prerequisiteActionIds.filter(id => id !== options.convergedActionId);
    changed = true;
  }

  const payload = JSON.parse(JSON.stringify(action.payload ?? {})) as Record<string, unknown>;
  const rewritePayloadObj = (obj: Record<string, unknown>): void => {
    const singleJournalFields = [
      'journal',
      'originalJournal',
      'reversingJournal',
      'captureJournal',
      'retiredPlannedJournal',
      'restoredPlannedJournal',
    ];
    for (const field of singleJournalFields) {
      if (isObject(obj[field])) {
        if (replaceIdInRecord(obj[field], 'id', duplicateJournalId, canonicalJournalId)) {
          changed = true;
        }
      }
    }

    const journalArrayFields = ['journals', 'sourceJournals', 'additionalSkippedJournals'];
    for (const field of journalArrayFields) {
      if (Array.isArray(obj[field])) {
        for (const item of obj[field]) {
          if (isObject(item) && replaceIdInRecord(item, 'id', duplicateJournalId, canonicalJournalId)) {
            changed = true;
          }
        }
      }
    }

    if (Array.isArray(obj.transactions)) {
      for (const tx of obj.transactions) {
        if (isObject(tx) && replaceIdInRecord(tx, 'journalId', duplicateJournalId, canonicalJournalId)) {
          changed = true;
        }
      }
    }

    if (isObject(obj.journalMetadata)) {
      if (replaceIdInRecord(obj.journalMetadata, 'journalId', duplicateJournalId, canonicalJournalId)) {
        changed = true;
      }
    }
    if (Array.isArray(obj.retargetedMetadata)) {
      for (const meta of obj.retargetedMetadata) {
        if (isObject(meta) && replaceIdInRecord(meta, 'journalId', duplicateJournalId, canonicalJournalId)) {
          changed = true;
        }
      }
    }

    if (Array.isArray(obj.openItems)) {
      for (const oi of obj.openItems) {
        if (
          isObject(oi) &&
          replaceIdInRecord(oi, 'originatingJournalId', duplicateJournalId, canonicalJournalId)
        ) {
          changed = true;
        }
      }
    }

    if (Array.isArray(obj.settlementAllocations)) {
      for (const sa of obj.settlementAllocations) {
        if (
          isObject(sa) &&
          replaceIdInRecord(sa, 'settlementJournalId', duplicateJournalId, canonicalJournalId)
        ) {
          changed = true;
        }
      }
    }

    if (isObject(obj.inboxRecord)) {
      if (replaceIdInRecord(obj.inboxRecord, 'linkedJournalId', duplicateJournalId, canonicalJournalId)) {
        changed = true;
      }
      if (replaceIdInRecord(obj.inboxRecord, 'duplicateJournalId', duplicateJournalId, canonicalJournalId)) {
        changed = true;
      }
    }
    if (Array.isArray(obj.inboxRecords)) {
      for (const inb of obj.inboxRecords) {
        if (isObject(inb)) {
          if (replaceIdInRecord(inb, 'linkedJournalId', duplicateJournalId, canonicalJournalId)) {
            changed = true;
          }
          if (replaceIdInRecord(inb, 'duplicateJournalId', duplicateJournalId, canonicalJournalId)) {
            changed = true;
          }
        }
      }
    }
  };
  rewritePayloadObj(payload);

  const auditEvents = (action.auditEvents ?? []).map(ev => {
    if (ev.entityType === 'journal' && ev.entityId === duplicateJournalId) {
      changed = true;
      return { ...ev, entityId: canonicalJournalId };
    }
    return ev;
  });

  if (!changed) return null;

  return {
    primaryAggregateKey,
    aggregateKeys,
    dependencies,
    baseRevisions,
    prerequisiteActionIds,
    payload,
    auditEvents,
  };
}

// --- Batch reconciliation engine (used for deterministic testing & 1,000-occurrence benchmarking) ---

export interface BatchOccurrenceRecord {
  workplaceId: WorkplaceId;
  plannedPaymentId: PlannedPaymentId;
  occurrenceDay: number;
  journal: SyncJournalPayload;
  transactions: readonly SyncTransactionPayload[];
  journalMetadata?: SyncJournalMetadataPayload | null;
  inboxRecords?: readonly SyncInboxRecordPayload[];
  auditEvents?: readonly SyncAuditEventPayload[];
  proposedNextOccurrence?: number | null;
}

export type BatchReconciliationDecision =
  | {
      kind: 'applied';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
    }
  | {
      kind: 'converged_duplicate_planned';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      retiredDuplicateJournalId: JournalId;
    }
  | {
      kind: 'converged_late_planned';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      retiredDuplicateJournalId: JournalId;
    }
  | {
      kind: 'converged_matching_posted';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      retiredDuplicateJournalId: JournalId;
      mergedAuditIds: string[];
      mergedEvidenceCount: number;
    }
  | {
      kind: 'conflict_diverged';
      occurrenceKey: string;
      canonicalJournalId: JournalId;
      rejectedDuplicateJournalId: JournalId;
    };

export interface BatchReconciliationSummary {
  decisions: BatchReconciliationDecision[];
  appliedCount: number;
  convergedDuplicatePlannedCount: number;
  convergedLatePlannedCount: number;
  convergedMatchingPostedCount: number;
  conflictDivergedCount: number;
  activePostedCount: number;
  mergedAuditCount: number;
  mergedEvidenceCount: number;
  updatedCursors: Map<PlannedPaymentId, CursorReconciliationResult>;
}

const STATUS_PRIORITY: Record<string, number> = {
  [JournalStatus.POSTED]: 1,
  [JournalStatus.SKIPPED]: 2,
  [JournalStatus.PLANNED]: 3,
};

/**
 * Reconciles a batch of incoming planned payment occurrences against accepted cloud
 * occurrences and schedule cursors in O(N) time using canonical
 * (workplaceId, plannedPaymentId, occurrenceDay) keys.
 */
export function reconcilePlannedOccurrencesBatch(input: {
  acceptedOccurrences: readonly BatchOccurrenceRecord[];
  incomingOccurrences: readonly BatchOccurrenceRecord[];
  schedules: ReadonlyMap<PlannedPaymentId, PlannedPaymentCursorState>;
  nowMs?: number;
}): BatchReconciliationSummary {
  const nowMs = input.nowMs ?? Date.now();
  const canonicalByKey = new Map<
    string,
    {
      journal: SyncJournalPayload;
      transactions: readonly SyncTransactionPayload[];
      metadata: SyncJournalMetadataPayload | null;
      inboxById: Map<string, SyncInboxRecordPayload>;
      auditIds: Set<string>;
    }
  >();

  for (const acc of input.acceptedOccurrences) {
    if (acc.journal.deletedAt !== null) continue;
    const key = buildOccurrenceIdentityKey(acc.workplaceId, acc.plannedPaymentId, acc.occurrenceDay);
    const existing = canonicalByKey.get(key);
    const existingPrio = existing ? (STATUS_PRIORITY[existing.journal.status] ?? 9) : 99;
    const accPrio = STATUS_PRIORITY[acc.journal.status] ?? 9;
    if (!existing || accPrio < existingPrio) {
      canonicalByKey.set(key, {
        journal: acc.journal,
        transactions: acc.transactions,
        metadata: acc.journalMetadata ?? null,
        inboxById: new Map((acc.inboxRecords ?? []).map(r => [r.id, r])),
        auditIds: new Set((acc.auditEvents ?? []).map(a => a.id)),
      });
    }
  }

  const cursorState = new Map<PlannedPaymentId, PlannedPaymentCursorState>();
  for (const [id, state] of input.schedules) {
    cursorState.set(id, { ...state });
  }
  const updatedCursors = new Map<PlannedPaymentId, CursorReconciliationResult>();

  const decisions: BatchReconciliationDecision[] = [];
  let appliedCount = 0;
  let convergedDuplicatePlannedCount = 0;
  let convergedLatePlannedCount = 0;
  let convergedMatchingPostedCount = 0;
  let conflictDivergedCount = 0;
  let mergedAuditCount = 0;
  let mergedEvidenceCount = 0;

  for (const inc of input.incomingOccurrences) {
    const key = buildOccurrenceIdentityKey(inc.workplaceId, inc.plannedPaymentId, inc.occurrenceDay);
    const canonical = canonicalByKey.get(key);

    if (!canonical || canonical.journal.id === inc.journal.id) {
      canonicalByKey.set(key, {
        journal: inc.journal,
        transactions: inc.transactions,
        metadata: inc.journalMetadata ?? null,
        inboxById: new Map((inc.inboxRecords ?? []).map(r => [r.id, r])),
        auditIds: new Set((inc.auditEvents ?? []).map(a => a.id)),
      });
      const plan = cursorState.get(inc.plannedPaymentId);
      if (plan) {
        const nextCursor = reconcilePlannedPaymentCursor(
          plan,
          inc.occurrenceDay,
          inc.proposedNextOccurrence,
        );
        if (nextCursor.changed) {
          plan.nextOccurrence = nextCursor.nextOccurrence;
          plan.status = nextCursor.status;
          updatedCursors.set(inc.plannedPaymentId, nextCursor);
        }
      }
      appliedCount++;
      decisions.push({
        kind: 'applied',
        occurrenceKey: key,
        canonicalJournalId: inc.journal.id,
      });
      continue;
    }

    // Rule 1 & Rule 2: incoming PLANNED vs accepted PLANNED/POSTED/SKIPPED
    if (inc.journal.status === JournalStatus.PLANNED) {
      if (canonical.journal.status === JournalStatus.PLANNED) {
        convergedDuplicatePlannedCount++;
        decisions.push({
          kind: 'converged_duplicate_planned',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          retiredDuplicateJournalId: inc.journal.id,
        });
      } else {
        convergedLatePlannedCount++;
        decisions.push({
          kind: 'converged_late_planned',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          retiredDuplicateJournalId: inc.journal.id,
        });
      }
      continue;
    }

    // Rules 3, 4, 5: competing POSTED vs accepted POSTED
    if (
      inc.journal.status === JournalStatus.POSTED &&
      canonical.journal.status === JournalStatus.POSTED
    ) {
      const equal = arePostedFinancialEntriesEqual(
        canonical.journal.currencyCode,
        canonical.transactions,
        inc.journal.currencyCode,
        inc.transactions,
        { leftJournalId: canonical.journal.id, rightJournalId: inc.journal.id },
      );

      if (equal) {
        const mergedAuditIds: string[] = [];
        for (const ev of inc.auditEvents ?? []) {
          if (!canonical.auditIds.has(ev.id)) {
            canonical.auditIds.add(ev.id);
            mergedAuditIds.push(ev.id);
            mergedAuditCount++;
          }
        }
        let addedEvidence = 0;
        const metaMerge = mergeNonConflictingJournalMetadata(
          canonical.metadata,
          inc.journalMetadata ?? null,
          canonical.journal.id,
          inc.occurrenceDay,
          nowMs,
        );
        if (metaMerge.changed) {
          canonical.metadata = metaMerge.merged;
          addedEvidence++;
        }
        for (const inbox of inc.inboxRecords ?? []) {
          const existingInbox = canonical.inboxById.get(inbox.id);
          if (
            !existingInbox ||
            (existingInbox.linkedJournalId === null && inbox.linkedJournalId !== null)
          ) {
            canonical.inboxById.set(inbox.id, {
              ...inbox,
              linkedJournalId:
                inbox.linkedJournalId === inc.journal.id
                  ? canonical.journal.id
                  : inbox.linkedJournalId,
            });
            addedEvidence++;
          }
        }
        mergedEvidenceCount += addedEvidence;
        convergedMatchingPostedCount++;
        decisions.push({
          kind: 'converged_matching_posted',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          retiredDuplicateJournalId: inc.journal.id,
          mergedAuditIds,
          mergedEvidenceCount: addedEvidence,
        });
      } else {
        conflictDivergedCount++;
        decisions.push({
          kind: 'conflict_diverged',
          occurrenceKey: key,
          canonicalJournalId: canonical.journal.id,
          rejectedDuplicateJournalId: inc.journal.id,
        });
      }
      continue;
    }

    // Incoming POSTED superseding accepted PLANNED
    if (
      inc.journal.status === JournalStatus.POSTED &&
      canonical.journal.status === JournalStatus.PLANNED
    ) {
      canonicalByKey.set(key, {
        journal: inc.journal,
        transactions: inc.transactions,
        metadata: inc.journalMetadata ?? null,
        inboxById: new Map((inc.inboxRecords ?? []).map(r => [r.id, r])),
        auditIds: new Set((inc.auditEvents ?? []).map(a => a.id)),
      });
      appliedCount++;
      decisions.push({
        kind: 'applied',
        occurrenceKey: key,
        canonicalJournalId: inc.journal.id,
      });
      continue;
    }

    // Competing POSTED vs SKIPPED or SKIPPED vs POSTED -> conflict
    conflictDivergedCount++;
    decisions.push({
      kind: 'conflict_diverged',
      occurrenceKey: key,
      canonicalJournalId: canonical.journal.id,
      rejectedDuplicateJournalId: inc.journal.id,
    });
  }

  let activePostedCount = 0;
  for (const entry of canonicalByKey.values()) {
    if (entry.journal.status === JournalStatus.POSTED && entry.journal.deletedAt === null) {
      activePostedCount++;
    }
  }

  return {
    decisions,
    appliedCount,
    convergedDuplicatePlannedCount,
    convergedLatePlannedCount,
    convergedMatchingPostedCount,
    conflictDivergedCount,
    activePostedCount,
    mergedAuditCount,
    mergedEvidenceCount,
    updatedCursors,
  };
}
