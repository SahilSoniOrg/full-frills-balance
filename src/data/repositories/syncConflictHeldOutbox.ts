import type SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import {
  checkAggregateExistsActive,
  type LoadedSyncEntities,
} from '@/src/data/repositories/syncEntityStore';
import { stageDuplicateOccurrenceRetirement } from '@/src/data/repositories/syncOccurrenceRetirement';
import {
  addBlockedAction,
  isActionBlockedByScope,
  parseJsonStringArray,
  type OutboxBlockedScope,
} from '@/src/data/repositories/syncOutboxDependencyGraph';
import {
  parseSyncActionId,
  parseSyncAggregateKey,
  type SyncActionId,
  type SyncAggregateKey,
} from '@/src/services/sync/outboxContracts';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';
import type { ConflictResolutionContextSnapshot } from './syncConflictEntityOperations';

export interface InvalidatedDependentAction {
  actionId: SyncActionId;
  missingDependency: SyncAggregateKey;
  errorCode: string;
  errorMessage: string;
}

export function dedupeRebuildRequests(
  requests: readonly BalanceRebuildRequest[],
): BalanceRebuildRequest[] {
  const earliestByAccount = new Map<AccountId, BalanceRebuildRequest>();
  for (const req of requests) {
    const prev = earliestByAccount.get(req.accountId);
    if (!prev || req.fromDate < prev.fromDate) {
      earliestByAccount.set(req.accountId, req);
    }
  }
  return [...earliestByAccount.values()];
}

export function retireDivergedOccurrence(
  workplaceId: WorkplaceId,
  snapshot: ConflictResolutionContextSnapshot,
  loaded: LoadedSyncEntities,
  ops: Model[],
  rebuildRequests: BalanceRebuildRequest[],
  nowMs: number,
): void {
  if (snapshot.conflictReason !== 'planned_occurrence_diverged') return;
  const proposedJrn = snapshot.proposedAction.payload.journal as { id?: string } | undefined;
  const dupId = typeof proposedJrn?.id === 'string' ? proposedJrn.id : null;
  if (!dupId || dupId === snapshot.entityId) return;

  stageDuplicateOccurrenceRetirement({
    duplicateJournalId: dupId,
    canonicalJournalId: snapshot.entityId,
    rows: {
      journal: loaded.journalsById.get(dupId),
      transactions: loaded.txByJournalId.get(dupId) ?? [],
      openItems: loaded.openItemsByJournalId.get(dupId) ?? [],
      settlementAllocations: loaded.settlementsByJournalId.get(dupId) ?? [],
      inboxRecords: loaded.inboxByJournalId.get(dupId) ?? [],
    },
    retiredAt: nowMs,
    forceRebuildOnTransactions: true,
    stageOp: (_table, _id, op) => ops.push(op),
    onRebuildAccount: (accountId, fromDate) => {
      rebuildRequests.push({ workplaceId, accountId, fromDate });
    },
  });
}

export function revalidateHeldOutboxActions(params: {
  heldRows: readonly SyncOutboxAction[];
  blocked: OutboxBlockedScope;
  loaded: LoadedSyncEntities;
  stagedActiveOverrides: ReadonlyMap<SyncAggregateKey, boolean>;
  ops: Model[];
  missingDepReasonSuffix: string;
  skipActionIds?: ReadonlySet<string>;
  rewritePrereqs: (oldPrereqs: string[]) => {
    nextPrereqs: string[];
    changed: boolean;
    dependedOnReplaced?: boolean;
  };
  reorderForNewAction?: {
    newActionKeys: ReadonlySet<string>;
    allocateSeq: () => number;
  };
}): {
  releasedActionIds: SyncActionId[];
  invalidatedActions: InvalidatedDependentAction[];
} {
  const {
    heldRows,
    blocked,
    loaded,
    stagedActiveOverrides,
    ops,
    missingDepReasonSuffix,
    skipActionIds,
    rewritePrereqs,
    reorderForNewAction,
  } = params;
  const releasedActionIds: SyncActionId[] = [];
  const invalidatedActions: InvalidatedDependentAction[] = [];

  for (const held of heldRows) {
    if (skipActionIds?.has(held.actionId)) continue;
    const oldPrereqs = parseJsonStringArray(held.prerequisiteActionIdsJson);
    const { nextPrereqs, changed, dependedOnReplaced } = rewritePrereqs(oldPrereqs);
    const deps = parseJsonStringArray(held.dependenciesJson).map(parseSyncAggregateKey);
    const keys = parseJsonStringArray(held.aggregateKeysJson);

    if (
      isActionBlockedByScope(blocked, {
        prerequisiteActionIds: nextPrereqs,
        dependencies: deps,
        aggregateKeys: keys,
      })
    ) {
      addBlockedAction(blocked, held.actionId, keys);
      if (changed) {
        ops.push(
          held.prepareUpdate(item => {
            item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
          }),
        );
      }
      continue;
    }

    const missingDep = deps.find(
      dep => !checkAggregateExistsActive(dep, loaded, stagedActiveOverrides),
    );
    if (missingDep) {
      const errorCode = 'DEPENDENCY_MISSING_AFTER_RESOLUTION';
      const errorMessage = `Required record ${missingDep} no longer exists ${missingDepReasonSuffix}`;
      addBlockedAction(blocked, held.actionId, keys);
      ops.push(
        held.prepareUpdate(item => {
          item.status = 'failed_validation';
          item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
          item.lastErrorCode = errorCode;
          item.lastErrorMessage = errorMessage;
          item.nextRetryAt = undefined;
        }),
      );
      invalidatedActions.push({
        actionId: parseSyncActionId(held.actionId),
        missingDependency: missingDep,
        errorCode,
        errorMessage,
      });
    } else {
      const dependsOnNewAction =
        reorderForNewAction !== undefined &&
        (Boolean(dependedOnReplaced) ||
          deps.some(k => reorderForNewAction.newActionKeys.has(k)) ||
          keys.some(k => reorderForNewAction.newActionKeys.has(k)));
      const updatedSeq = dependsOnNewAction ? reorderForNewAction.allocateSeq() : held.sequenceNum;
      ops.push(
        held.prepareUpdate(item => {
          item.status = 'pending';
          if (reorderForNewAction !== undefined) item.sequenceNum = updatedSeq;
          item.prerequisiteActionIdsJson = JSON.stringify(nextPrereqs);
          item.lastErrorCode = undefined;
          item.lastErrorMessage = undefined;
          item.nextRetryAt = undefined;
        }),
      );
      releasedActionIds.push(parseSyncActionId(held.actionId));
    }
  }

  return { releasedActionIds, invalidatedActions };
}
