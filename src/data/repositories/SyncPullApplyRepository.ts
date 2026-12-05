import { database } from '@/src/data/database/Database';
import PlannedPayment from '@/src/data/models/PlannedPayment';
import SyncConflict from '@/src/data/models/SyncConflict';
import SyncOutboxAction from '@/src/data/models/SyncOutboxAction';
import WorkplaceSyncState from '@/src/data/models/WorkplaceSyncState';
import {
  balanceRebuildIntentRepository,
  type BalanceRebuildRequest,
} from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { setTimestamps } from '@/src/data/repositories/syncEntityRowPrep';
import {
  applyPulledEntryEntities,
  arrayField,
  collectIdsFromPulledEntries,
  createEmptyEntityIdCollection,
  loadTargetedSyncEntities,
  stageIdempotentAuditLogs,
  type LoadedSyncEntities,
} from '@/src/data/repositories/syncEntityStore';
import {
  loadDuplicateOccurrenceRows,
  stageDuplicateOccurrenceRetirement,
} from '@/src/data/repositories/syncOccurrenceRetirement';
import {
  addBlockedAction,
  createBlockedScope,
  isActionBlockedByScope,
} from '@/src/data/repositories/syncOutboxDependencyGraph';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  validateWorkplaceId,
  workplaceSyncStateRepository,
} from '@/src/data/repositories/WorkplaceSyncStateRepository';
import {
  arePostedFinancialEntriesEqual,
  buildOccurrenceIdentityKey,
  extractOccurrenceDay,
  rewriteOutboxActionJournalId,
  type RewrittenOutboxAction,
} from '@/src/services/planned-payment/plannedOccurrenceConvergence';
import { isConflictEligibleEntityType } from '@/src/services/sync/conflictEntityTypes';
import type {
  SyncConflictProposalPayload,
  SyncPullChangeEntry,
} from '@/src/services/sync/contracts';
import type {
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  parseSyncCheckpoint,
  splitSyncAggregateKey,
  type SyncActionId,
  type SyncActionKind,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import { JournalStatus, PlannedPaymentStatus } from '@/src/types/enums';
import type { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { Model, Q } from '@nozbe/watermelondb';

export interface ApplyPulledPageInput {
  workplaceId: WorkplaceId;
  entries: readonly SyncPullChangeEntry[];
  nextSeq: number;
  syncedAt: number;
}

export interface ApplyPulledPageResult {
  appliedEntryCount: number;
  createdConflictCount: number;
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildAccountIds: AccountId[];
  nextCheckpoint: number;
}

export interface ApplyPushOccurrenceConvergenceInput {
  workplaceId: WorkplaceId;
  actionId: string;
  canonicalJournalId: string | null;
  duplicateJournalId: string | null;
  plannedPaymentId: string | null;
  nextOccurrence?: number;
  plannedPaymentStatus?: string;
  serverSeq?: number;
  serverAcceptedAt?: number;
  newRevisions?: Record<string, number>;
  syncedAt: number;
}

export interface ApplyPushOccurrenceConvergenceResult {
  retiredDuplicateJournal: boolean;
  rewrittenOutboxActionCount: number;
  rebuildAccountIds: AccountId[];
}

interface OutboxStatusOverride {
  status: string;
  serverSeq?: number;
  serverAcceptedAt?: number;
  lastErrorCode?: string;
  lastErrorMessage?: string;
  rewritten?: RewrittenOutboxAction;
}

function buildPulledOccurrenceIndex(workplaceId: WorkplaceId, entry: SyncPullChangeEntry) {
  const pulledJournals = arrayField<SyncJournalPayload>(entry.entities, 'journals');
  const pulledTransactions = arrayField<SyncTransactionPayload>(entry.entities, 'transactions');
  const pulledMetaByJournalId = new Map<string, SyncJournalMetadataPayload>();
  for (const meta of arrayField<SyncJournalMetadataPayload>(entry.entities, 'journalMetadata')) {
    pulledMetaByJournalId.set(meta.journalId, meta);
  }
  const byKey = new Map<
    string,
    {
      journal: SyncJournalPayload;
      transactions: SyncTransactionPayload[];
      occurrenceDay: number;
    }
  >();
  for (const jrn of pulledJournals) {
    if (jrn.plannedPaymentId && jrn.deletedAt === null) {
      const meta = pulledMetaByJournalId.get(jrn.id);
      const occDay = extractOccurrenceDay(jrn.journalDate, meta?.metadataJson);
      byKey.set(buildOccurrenceIdentityKey(workplaceId, jrn.plannedPaymentId, occDay), {
        journal: jrn,
        transactions: pulledTransactions.filter(t => t.journalId === jrn.id),
        occurrenceDay: occDay,
      });
    }
  }
  return byKey;
}

function reconcileRemoteEntryWithOutbox(params: {
  workplaceId: WorkplaceId;
  entry: SyncPullChangeEntry;
  syncedAt: number;
  outboxRows: readonly SyncOutboxAction[];
  outboxStatusOverrides: Map<string, OutboxStatusOverride>;
  existingConflictByActionId: ReadonlyMap<string, SyncConflict>;
  loaded: LoadedSyncEntities;
  stageOp: (table: string, id: string, op: Model) => void;
  markAccountRebuild: (accountId: AccountId, dateMs: number) => void;
  conflictOps: Model[];
  isUnpushed: (row: SyncOutboxAction) => boolean;
}): number {
  const {
    workplaceId,
    entry,
    syncedAt,
    outboxRows,
    outboxStatusOverrides,
    existingConflictByActionId,
    loaded,
    stageOp,
    markAccountRebuild,
    conflictOps,
    isUnpushed,
  } = params;

  let createdConflictCount = 0;
  const blocked = createBlockedScope();
  const pulledOccurrenceByKey = buildPulledOccurrenceIndex(workplaceId, entry);
  const retiredDupToCanonical = new Map<
    JournalId,
    { canonicalId: JournalId; actionId: SyncActionId }
  >();

  for (const row of outboxRows) {
    if (!isUnpushed(row) || row.kind === 'audit.append') continue;

    if (retiredDupToCanonical.size > 0) {
      for (const [dupId, { canonicalId, actionId: convergedId }] of retiredDupToCanonical) {
        const currentOverride = outboxStatusOverrides.get(row.actionId);
        const rewritten = rewriteOutboxActionJournalId(
          {
            actionId: row.actionId as SyncActionId,
            kind: row.kind as SyncActionKind,
            primaryAggregateKey: parseSyncAggregateKey(
              currentOverride?.rewritten?.primaryAggregateKey ?? row.primaryAggregateKey,
            ),
            aggregateKeys: (
              currentOverride?.rewritten?.aggregateKeys ??
              (JSON.parse(row.aggregateKeysJson) as string[])
            ).map(parseSyncAggregateKey),
            dependencies: (
              currentOverride?.rewritten?.dependencies ??
              (JSON.parse(row.dependenciesJson) as string[])
            ).map(parseSyncAggregateKey),
            baseRevisions:
              currentOverride?.rewritten?.baseRevisions ?? JSON.parse(row.baseRevisionsJson),
            prerequisiteActionIds:
              currentOverride?.rewritten?.prerequisiteActionIds ??
              JSON.parse(row.prerequisiteActionIdsJson),
            payload: currentOverride?.rewritten?.payload ?? JSON.parse(row.payloadJson),
            auditEvents: currentOverride?.rewritten?.auditEvents ?? JSON.parse(row.auditEventsJson),
          },
          dupId,
          canonicalId,
          {
            canonicalRevision: entry.revisions[formatSyncAggregateKey('journal', canonicalId)],
            convergedActionId: convergedId,
          },
        );
        if (rewritten) {
          outboxStatusOverrides.set(row.actionId, {
            ...(currentOverride ?? { status: row.status }),
            rewritten,
          });
        }
      }
    }

    const currentOverride = outboxStatusOverrides.get(row.actionId);
    const rowKeys: string[] =
      currentOverride?.rewritten?.aggregateKeys ?? JSON.parse(row.aggregateKeysJson);
    const rowBaseRevs: Record<string, number | null> =
      currentOverride?.rewritten?.baseRevisions ?? JSON.parse(row.baseRevisionsJson);
    const rowPayload: Record<string, unknown> =
      currentOverride?.rewritten?.payload ?? JSON.parse(row.payloadJson);

    // Planned payment occurrence convergence on pull before revision_mismatch check.
    if (row.kind === 'planned_payment.occurrence_settle' && pulledOccurrenceByKey.size > 0) {
      const localJrn =
        (rowPayload.journal as SyncJournalPayload | undefined) ??
        (rowPayload.captureJournal as SyncJournalPayload | undefined);
      const localPlanId =
        typeof rowPayload.plannedPaymentId === 'string'
          ? rowPayload.plannedPaymentId
          : (localJrn?.plannedPaymentId ?? null);

      if (localJrn && localPlanId && localJrn.deletedAt === null) {
        const localMeta = rowPayload.journalMetadata as SyncJournalMetadataPayload | undefined;
        const localOccDay = extractOccurrenceDay(
          localJrn.journalDate,
          localMeta?.metadataJson,
          typeof rowPayload.occurrenceDay === 'number' ? rowPayload.occurrenceDay : undefined,
        );
        const occKey = buildOccurrenceIdentityKey(workplaceId, localPlanId, localOccDay);
        const pulledOcc = pulledOccurrenceByKey.get(occKey);
        if (pulledOcc && pulledOcc.journal.id !== localJrn.id) {
          const localTxs = Array.isArray(rowPayload.transactions)
            ? (rowPayload.transactions as SyncTransactionPayload[])
            : [];
          const retireLocalDuplicate = (canonicalId: JournalId) => {
            stageDuplicateOccurrenceRetirement({
              duplicateJournalId: localJrn.id,
              canonicalJournalId: canonicalId,
              rows: {
                journal: loaded.journalsById.get(localJrn.id),
                transactions: loaded.txByJournalId.get(localJrn.id) ?? [],
                openItems: loaded.openItemsByJournalId.get(localJrn.id) ?? [],
                settlementAllocations: loaded.settlementsByJournalId.get(localJrn.id) ?? [],
                inboxRecords: loaded.inboxByJournalId.get(localJrn.id) ?? [],
              },
              retiredAt: syncedAt,
              forceRebuildOnTransactions: localJrn.status === JournalStatus.POSTED,
              stageOp,
              onRebuildAccount: markAccountRebuild,
            });
          };

          if (localJrn.status === JournalStatus.PLANNED) {
            retireLocalDuplicate(pulledOcc.journal.id);
            retiredDupToCanonical.set(localJrn.id, {
              canonicalId: pulledOcc.journal.id,
              actionId: row.actionId as SyncActionId,
            });
            outboxStatusOverrides.set(row.actionId, {
              status: 'applied',
              serverSeq: entry.serverSeq,
              serverAcceptedAt: entry.serverAcceptedAt,
            });
            continue;
          }

          if (
            localJrn.status === JournalStatus.POSTED &&
            pulledOcc.journal.status === JournalStatus.POSTED
          ) {
            const entriesMatch = arePostedFinancialEntriesEqual(
              pulledOcc.journal.currencyCode,
              pulledOcc.transactions,
              localJrn.currencyCode,
              localTxs,
              { leftJournalId: pulledOcc.journal.id, rightJournalId: localJrn.id },
            );
            if (entriesMatch) {
              retireLocalDuplicate(pulledOcc.journal.id);
              retiredDupToCanonical.set(localJrn.id, {
                canonicalId: pulledOcc.journal.id,
                actionId: row.actionId as SyncActionId,
              });
              const localAudits: SyncAuditEventPayload[] = JSON.parse(row.auditEventsJson);
              const hasExtraEvidence =
                localAudits.length > 0 ||
                Boolean(rowPayload.inboxRecord) ||
                (Array.isArray(rowPayload.inboxRecords) && rowPayload.inboxRecords.length > 0) ||
                Boolean(localMeta?.originalSmsId) ||
                Boolean(localMeta?.referenceNumber);
              if (!hasExtraEvidence) {
                outboxStatusOverrides.set(row.actionId, {
                  status: 'applied',
                  serverSeq: entry.serverSeq,
                  serverAcceptedAt: entry.serverAcceptedAt,
                });
              }
              continue;
            }

            // Diverging POSTED: never leave two active POSTED journals.
            retireLocalDuplicate(pulledOcc.journal.id);
            const canonKey = formatSyncAggregateKey('journal', pulledOcc.journal.id);
            const proposal: SyncConflictProposalPayload = {
              conflictId: generator(),
              actionId: row.actionId,
              workplaceId,
              aggregateKey: canonKey,
              entityType: 'journal',
              entityId: pulledOcc.journal.id,
              conflictReason: 'planned_occurrence_diverged',
              acceptedRevision: entry.revisions[canonKey] ?? 1,
              acceptedSeq: entry.serverSeq,
              acceptedAt: entry.serverAcceptedAt,
              acceptedByDeviceId: entry.originDeviceId,
              acceptedState: entry.entities,
              proposedBaseRevision: rowBaseRevs[canonKey] ?? null,
              proposedActionKind: row.kind,
            };
            conflictOps.push(
              syncConflictRepository.prepareUpsertSync(existingConflictByActionId, {
                workplaceId,
                proposal,
                proposedAction: {
                  actionId: row.actionId,
                  kind: row.kind,
                  primaryAggregateKey: row.primaryAggregateKey,
                  aggregateKeys: rowKeys,
                  baseRevisions: rowBaseRevs,
                  dependencies: JSON.parse(row.dependenciesJson),
                  payload: rowPayload,
                  auditEvents: JSON.parse(row.auditEventsJson),
                  clientEditedAt: row.clientEditedAt,
                },
              }),
            );
            createdConflictCount++;
            outboxStatusOverrides.set(row.actionId, {
              status: 'conflicted',
              lastErrorCode: 'planned_occurrence_diverged',
              lastErrorMessage:
                'Competing POSTED entries for the same planned payment occurrence differ',
            });
            addBlockedAction(blocked, row.actionId, rowKeys);
            continue;
          }
        }
      }
    }

    const overlappingKey = rowKeys.find(k => {
      if (!(k in entry.revisions)) return false;
      if (
        row.kind === 'planned_payment.occurrence_settle' &&
        k.startsWith('planned_payment:') &&
        !entry.kind.endsWith('.delete') &&
        entry.tombstones.length === 0
      ) {
        return false;
      }
      return true;
    });

    if (overlappingKey) {
      const incomingRev = entry.revisions[overlappingKey];
      const localBaseRev = rowBaseRevs[overlappingKey] ?? null;
      if (localBaseRev === null || localBaseRev < incomingRev) {
        const { entityType, entityId } = splitSyncAggregateKey(
          parseSyncAggregateKey(overlappingKey),
        );
        if (!isConflictEligibleEntityType(entityType)) continue;
        const isDeleted =
          entry.tombstones.length > 0 ||
          entry.kind.endsWith('.delete') ||
          entry.kind === 'person_account.unlink';
        const proposal: SyncConflictProposalPayload = {
          conflictId: generator(),
          actionId: row.actionId,
          workplaceId,
          aggregateKey: overlappingKey,
          entityType,
          entityId,
          conflictReason: isDeleted ? 'accepted_deletion' : 'revision_mismatch',
          acceptedRevision: incomingRev,
          acceptedSeq: entry.serverSeq,
          acceptedAt: entry.serverAcceptedAt,
          acceptedByDeviceId: entry.originDeviceId,
          acceptedState: entry.entities,
          proposedBaseRevision: localBaseRev,
          proposedActionKind: row.kind,
        };
        conflictOps.push(
          syncConflictRepository.prepareUpsertSync(existingConflictByActionId, {
            workplaceId,
            proposal,
            proposedAction: {
              actionId: row.actionId,
              kind: row.kind,
              primaryAggregateKey: row.primaryAggregateKey,
              aggregateKeys: rowKeys,
              baseRevisions: rowBaseRevs,
              dependencies: JSON.parse(row.dependenciesJson),
              payload: rowPayload,
              auditEvents: JSON.parse(row.auditEventsJson),
              clientEditedAt: row.clientEditedAt,
            },
          }),
        );
        createdConflictCount++;
        outboxStatusOverrides.set(row.actionId, {
          status: 'conflicted',
          lastErrorCode: proposal.conflictReason,
          lastErrorMessage: `Pulled newer server revision ${incomingRev} for ${overlappingKey}`,
        });
        addBlockedAction(blocked, row.actionId, rowKeys);
        continue;
      }
    }

    const prereqs: string[] =
      currentOverride?.rewritten?.prerequisiteActionIds ??
      JSON.parse(row.prerequisiteActionIdsJson);
    const deps: string[] =
      currentOverride?.rewritten?.dependencies ?? JSON.parse(row.dependenciesJson);
    if (
      isActionBlockedByScope(blocked, {
        prerequisiteActionIds: prereqs,
        dependencies: deps,
        aggregateKeys: rowKeys,
      })
    ) {
      outboxStatusOverrides.set(row.actionId, {
        ...(currentOverride ?? {}),
        status: 'held',
        lastErrorCode: 'HELD_BY_CONFLICT',
        lastErrorMessage: 'Waiting on conflicted prerequisite action',
      });
      addBlockedAction(blocked, row.actionId, rowKeys);
    }
  }

  return createdConflictCount;
}

/**
 * Applies a pulled page of strictly ordered server change entries in ONE durable
 * WatermelonDB transaction: entity upserts/tombstones, entity revisions, idempotent
 * audit logs, conflict envelopes for stale unpushed local actions, balance rebuild
 * intents, and checkpoint advancement last in the same batch.
 */
export class SyncPullApplyRepository {
  async applyPulledPage(input: ApplyPulledPageInput): Promise<ApplyPulledPageResult> {
    const { workplaceId, entries, nextSeq, syncedAt } = input;
    validateWorkplaceId(workplaceId);
    parseSyncCheckpoint(nextSeq);

    let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
    let createdConflictCount = 0;
    let appliedEntryCount = 0;
    const earliestTxDateByAccount = new Map<AccountId, number>();

    const ids = createEmptyEntityIdCollection();
    collectIdsFromPulledEntries(entries, ids);

    await database.write(async () => {
      const [syncStateRows, outboxRows, conflictRows] = await Promise.all([
        database
          .get<WorkplaceSyncState>('workplace_sync_states')
          .query(Q.where('workplace_id', workplaceId))
          .fetch(),
        database
          .get<SyncOutboxAction>('sync_outbox_actions')
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
        database
          .get<SyncConflict>('sync_conflicts')
          .query(Q.where('workplace_id', workplaceId), Q.where('status', 'open'))
          .fetch(),
      ]);

      // Preload candidate local duplicate occurrence journals + child rows up front
      // so planned-payment convergence never issues N+1 queries inside the entry loop.
      for (const row of outboxRows) {
        if (
          row.kind === 'planned_payment.occurrence_settle' &&
          (row.status === 'pending' || row.status === 'in_flight' || row.status === 'held')
        ) {
          const payload = JSON.parse(row.payloadJson) as Record<string, unknown>;
          const localJrn =
            (payload.journal as { id?: string } | undefined) ??
            (payload.captureJournal as { id?: string } | undefined);
          if (typeof localJrn?.id === 'string') {
            ids.journalIds.add(localJrn.id);
            ids.journalChildrenJournalIds.add(localJrn.id);
            ids.inboxLinkedJournalIds.add(localJrn.id);
          }
        }
      }

      const loaded = await loadTargetedSyncEntities(workplaceId, ids);
      const currentState = syncStateRows[0];
      const existingOutboxByActionId = new Map(outboxRows.map(row => [row.actionId, row]));
      const existingConflictByActionId = new Map(conflictRows.map(row => [row.actionId, row]));

      const stagedByTableAndId = new Map<string, Model>();
      const stageOp = (table: string, id: string, op: Model) => {
        stagedByTableAndId.set(`${table}:${id}`, op);
      };

      const mergedRevisions: Record<string, number> = {};
      const outboxStatusOverrides = new Map<string, OutboxStatusOverride>();
      const conflictOps: Model[] = [];

      const markAccountRebuild = (accountId: AccountId, dateMs: number) => {
        const prev = earliestTxDateByAccount.get(accountId);
        if (prev === undefined || dateMs < prev) {
          earliestTxDateByAccount.set(accountId, dateMs);
        }
      };

      const isUnpushed = (row: SyncOutboxAction) => {
        const status = outboxStatusOverrides.get(row.actionId)?.status ?? row.status;
        return status === 'pending' || status === 'in_flight' || status === 'held';
      };

      const orderedEntries = [...entries].sort((a, b) => a.serverSeq - b.serverSeq);

      for (const entry of orderedEntries) {
        if (currentState && entry.serverSeq <= currentState.lastAcceptedCheckpoint) {
          continue;
        }
        appliedEntryCount++;

        for (const [key, rev] of Object.entries(entry.revisions)) {
          mergedRevisions[key] = Math.max(mergedRevisions[key] ?? 0, rev);
        }

        const localMatchingAction = existingOutboxByActionId.get(entry.actionId);
        if (localMatchingAction) {
          if (localMatchingAction.status !== 'applied') {
            outboxStatusOverrides.set(entry.actionId, {
              status: 'applied',
              serverSeq: entry.serverSeq,
              serverAcceptedAt: entry.serverAcceptedAt,
            });
          }
          const touchedKeys = new Set(Object.keys(entry.revisions));
          const hasNewerUnpushedEdit = outboxRows.some(row => {
            if (row.actionId === entry.actionId) return false;
            if (row.sequenceNum <= localMatchingAction.sequenceNum) return false;
            if (!isUnpushed(row)) return false;
            const rowKeys: string[] = JSON.parse(row.aggregateKeysJson);
            return rowKeys.some(k => touchedKeys.has(k));
          });
          stageIdempotentAuditLogs(
            workplaceId,
            entry.auditLogs as SyncAuditEventPayload[],
            loaded.existingAuditIds,
            stageOp,
          );
          if (hasNewerUnpushedEdit || localMatchingAction.status === 'applied') {
            continue;
          }
        } else {
          createdConflictCount += reconcileRemoteEntryWithOutbox({
            workplaceId,
            entry,
            syncedAt,
            outboxRows,
            outboxStatusOverrides,
            existingConflictByActionId,
            loaded,
            stageOp,
            markAccountRebuild,
            conflictOps,
            isUnpushed,
          });
        }

        const entrySettings = applyPulledEntryEntities({
          workplaceId,
          entry,
          loaded,
          stageOp,
          onRebuildAccount: markAccountRebuild,
        });
        if (entrySettings) updatedSettings = entrySettings;
      }

      const ops: Model[] = [...stagedByTableAndId.values(), ...conflictOps];

      for (const row of outboxRows) {
        const override = outboxStatusOverrides.get(row.actionId);
        const effectiveStatus = override?.status ?? row.status;
        const effectiveSeq = override?.serverSeq ?? row.serverSeq ?? null;
        if (effectiveStatus === 'applied' && effectiveSeq !== null && effectiveSeq <= nextSeq) {
          ops.push(row.prepareDestroyPermanently());
        } else if (override) {
          ops.push(
            row.prepareUpdate(item => {
              item.status = override.status;
              if (override.serverSeq !== undefined) {
                item.serverSeq = Math.max(item.serverSeq ?? 0, override.serverSeq);
              }
              if (override.serverAcceptedAt !== undefined) {
                item.serverAcceptedAt = override.serverAcceptedAt;
              }
              if (override.lastErrorCode !== undefined) {
                item.lastErrorCode = override.lastErrorCode;
              }
              if (override.lastErrorMessage !== undefined) {
                item.lastErrorMessage = override.lastErrorMessage;
              }
              if (override.rewritten) {
                item.primaryAggregateKey = override.rewritten.primaryAggregateKey;
                item.aggregateKeysJson = JSON.stringify(override.rewritten.aggregateKeys);
                item.dependenciesJson = JSON.stringify(override.rewritten.dependencies);
                item.baseRevisionsJson = JSON.stringify(override.rewritten.baseRevisions);
                item.prerequisiteActionIdsJson = JSON.stringify(
                  override.rewritten.prerequisiteActionIds,
                );
                item.payloadJson = JSON.stringify(override.rewritten.payload);
                item.auditEventsJson = JSON.stringify(override.rewritten.auditEvents);
              }
            }),
          );
        }
      }

      if (Object.keys(mergedRevisions).length > 0) {
        const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
          workplaceId,
          mergedRevisions,
          nextSeq,
        );
        ops.push(...prepareRevisions());
      }

      if (earliestTxDateByAccount.size > 0) {
        const rebuildRequests: BalanceRebuildRequest[] = [];
        for (const [accountId, fromDate] of earliestTxDateByAccount) {
          rebuildRequests.push({ workplaceId, accountId, fromDate });
        }
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(rebuildRequests);
        ops.push(...prepareRebuilds());
      }

      // Advance checkpoint LAST in this same atomic transaction
      const effectiveCheckpoint = Math.max(currentState?.lastAcceptedCheckpoint ?? 0, nextSeq);
      ops.push(
        currentState
          ? currentState.prepareUpdate(row => {
              row.lastAcceptedCheckpoint = effectiveCheckpoint;
              row.lastSyncedAt = syncedAt;
              row.lastSyncError = undefined;
              if (row.syncPausedReason === 'auth_required') {
                row.syncPausedReason = undefined;
              }
            })
          : database.get<WorkplaceSyncState>('workplace_sync_states').prepareCreate(row => {
              row._raw.id = workplaceId;
              row.workplaceId = workplaceId;
              row.cloudWorkplaceId = workplaceId;
              row.syncMode = 'automatic';
              row.lastAcceptedCheckpoint = effectiveCheckpoint;
              row.lastSyncedAt = syncedAt;
            }),
      );

      await database.batch(ops);
    });

    return {
      appliedEntryCount,
      createdConflictCount,
      updatedSettings,
      rebuildAccountIds: [...earliestTxDateByAccount.keys()],
      nextCheckpoint: nextSeq,
    };
  }

  /**
   * Atomically applies a server `planned_occurrence_converged` push outcome:
   * retires the duplicate local journal and its child rows (staging balance rebuilds
   * if it was POSTED), retargets local inbox records, rewrites queued dependent outbox
   * actions to reference `canonicalJournalId`, advances the local planned payment cursor
   * monotonically, upserts entity revisions, and marks/prunes the converged outbox action.
   */
  async applyPushOccurrenceConvergence(
    input: ApplyPushOccurrenceConvergenceInput,
  ): Promise<ApplyPushOccurrenceConvergenceResult> {
    const {
      workplaceId,
      actionId,
      canonicalJournalId,
      duplicateJournalId,
      plannedPaymentId,
      nextOccurrence,
      plannedPaymentStatus,
      serverSeq,
      serverAcceptedAt,
      newRevisions,
      syncedAt,
    } = input;
    validateWorkplaceId(workplaceId);

    let retiredDuplicateJournal = false;
    let rewrittenOutboxActionCount = 0;
    const earliestTxDateByAccount = new Map<AccountId, number>();
    const shouldRetireDup =
      Boolean(duplicateJournalId) &&
      Boolean(canonicalJournalId) &&
      duplicateJournalId !== canonicalJournalId;

    await database.write(async () => {
      const [syncStateRows, outboxRows, duplicateRows, planRows] = await Promise.all([
        database
          .get<WorkplaceSyncState>('workplace_sync_states')
          .query(Q.where('workplace_id', workplaceId))
          .fetch(),
        database
          .get<SyncOutboxAction>('sync_outbox_actions')
          .query(Q.where('workplace_id', workplaceId), Q.sortBy('sequence_num', Q.asc))
          .fetch(),
        shouldRetireDup && duplicateJournalId
          ? loadDuplicateOccurrenceRows(workplaceId, duplicateJournalId)
          : Promise.resolve(null),
        plannedPaymentId
          ? database
              .get<PlannedPayment>('planned_payments')
              .query(Q.where('workplace_id', workplaceId), Q.where('id', plannedPaymentId))
              .fetch()
          : Promise.resolve([]),
      ]);

      const currentState = syncStateRows[0];
      const ops: Model[] = [];

      if (shouldRetireDup && canonicalJournalId && duplicateJournalId && duplicateRows) {
        retiredDuplicateJournal = stageDuplicateOccurrenceRetirement({
          duplicateJournalId,
          canonicalJournalId,
          rows: duplicateRows,
          retiredAt: syncedAt,
          stageOp: (_table, _id, op) => ops.push(op),
          onRebuildAccount: (accountId, transactionDate) => {
            const prev = earliestTxDateByAccount.get(accountId);
            if (prev === undefined || transactionDate < prev) {
              earliestTxDateByAccount.set(accountId, transactionDate);
            }
          },
        });
      }

      const plan = planRows[0];
      if (plan && nextOccurrence !== undefined) {
        const effectiveNext = Math.max(plan.nextOccurrence, nextOccurrence);
        const nextStatus =
          plannedPaymentStatus === PlannedPaymentStatus.COMPLETED ||
          (plan.endDate !== undefined && effectiveNext > plan.endDate)
            ? PlannedPaymentStatus.COMPLETED
            : plan.status;
        if (effectiveNext !== plan.nextOccurrence || nextStatus !== plan.status) {
          ops.push(
            plan.prepareUpdate(row => {
              row.nextOccurrence = effectiveNext;
              row.status = nextStatus;
              setTimestamps(row, { updatedAt: syncedAt });
            }),
          );
        }
      }

      const canonicalRevision =
        canonicalJournalId && newRevisions
          ? newRevisions[formatSyncAggregateKey('journal', canonicalJournalId)]
          : undefined;

      for (const row of outboxRows) {
        if (row.actionId === actionId) {
          if (
            serverSeq === undefined ||
            (currentState && serverSeq <= currentState.lastAcceptedCheckpoint)
          ) {
            ops.push(row.prepareDestroyPermanently());
          } else {
            ops.push(
              row.prepareUpdate(item => {
                item.status = 'applied';
                item.serverSeq = Math.max(item.serverSeq ?? 0, serverSeq);
                if (serverAcceptedAt !== undefined) {
                  item.serverAcceptedAt = serverAcceptedAt;
                }
                item.lastErrorCode = undefined;
                item.lastErrorMessage = undefined;
              }),
            );
          }
          continue;
        }

        if (
          shouldRetireDup &&
          canonicalJournalId &&
          duplicateJournalId &&
          (row.status === 'pending' || row.status === 'in_flight' || row.status === 'held')
        ) {
          const rewritten = rewriteOutboxActionJournalId(
            {
              actionId: row.actionId as SyncActionId,
              kind: row.kind as SyncActionKind,
              primaryAggregateKey: parseSyncAggregateKey(row.primaryAggregateKey),
              aggregateKeys: (JSON.parse(row.aggregateKeysJson) as string[]).map(
                parseSyncAggregateKey,
              ),
              dependencies: (JSON.parse(row.dependenciesJson) as string[]).map(
                parseSyncAggregateKey,
              ),
              baseRevisions: JSON.parse(row.baseRevisionsJson),
              prerequisiteActionIds: JSON.parse(row.prerequisiteActionIdsJson),
              payload: JSON.parse(row.payloadJson),
              auditEvents: JSON.parse(row.auditEventsJson),
            },
            duplicateJournalId as JournalId,
            canonicalJournalId as JournalId,
            {
              canonicalRevision,
              convergedActionId: actionId as SyncActionId,
            },
          );
          if (rewritten) {
            rewrittenOutboxActionCount++;
            ops.push(
              row.prepareUpdate(item => {
                item.primaryAggregateKey = rewritten.primaryAggregateKey;
                item.aggregateKeysJson = JSON.stringify(rewritten.aggregateKeys);
                item.dependenciesJson = JSON.stringify(rewritten.dependencies);
                item.baseRevisionsJson = JSON.stringify(rewritten.baseRevisions);
                item.prerequisiteActionIdsJson = JSON.stringify(rewritten.prerequisiteActionIds);
                item.payloadJson = JSON.stringify(rewritten.payload);
                item.auditEventsJson = JSON.stringify(rewritten.auditEvents);
                if (item.status === 'held' && rewritten.prerequisiteActionIds.length === 0) {
                  item.status = 'pending';
                  item.lastErrorCode = undefined;
                  item.lastErrorMessage = undefined;
                }
              }),
            );
          }
        }
      }

      if (newRevisions && Object.keys(newRevisions).length > 0) {
        const prepareRevisions = await workplaceSyncStateRepository.prepareEntityRevisionUpserts(
          workplaceId,
          newRevisions,
          serverSeq ?? currentState?.lastAcceptedCheckpoint ?? 0,
        );
        ops.push(...prepareRevisions());
      }

      if (earliestTxDateByAccount.size > 0) {
        const rebuildRequests: BalanceRebuildRequest[] = [];
        for (const [accountId, fromDate] of earliestTxDateByAccount) {
          rebuildRequests.push({ workplaceId, accountId, fromDate });
        }
        const prepareRebuilds =
          await balanceRebuildIntentRepository.prepareUpserts(rebuildRequests);
        ops.push(...prepareRebuilds());
      }

      if (ops.length > 0) {
        await database.batch(ops);
      }
    });

    return {
      retiredDuplicateJournal,
      rewrittenOutboxActionCount,
      rebuildAccountIds: [...earliestTxDateByAccount.keys()],
    };
  }
}

export const syncPullApplyRepository = new SyncPullApplyRepository();
