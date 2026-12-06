import {
  applySyncEntityBundle,
  type SyncEntityBundle,
} from '@/src/data/repositories/applySyncEntityBundle';
import { isRowSoftDeleted, setTimestamps } from '@/src/data/repositories/syncEntityRowPrep';
import {
  addAggregateKeyToIdCollection,
  checkAggregateExistsActive,
  createEmptyEntityIdCollection,
  loadTargetedSyncEntities,
  type LoadedSyncEntities,
  type SyncEntityIdCollection,
} from '@/src/data/repositories/syncEntityStore';
import { createJournalConflictOperation } from '@/src/data/repositories/syncConflictJournalOperations';
import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import { isRecord as isObject } from '@/src/services/sync/payloadUtils';
import type {
  SyncAccountMatcherPayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import {
  assertConflictEligible,
  SyncConflictInvariantError,
  type SyncConflictEntityType,
} from '@/src/services/sync/conflictEntityTypes';
import type { SyncConflictReason } from '@/src/services/sync/contracts';
import type {
  SyncInboxRecordPayload,
  SyncJournalMetadataPayload,
  SyncJournalPayload,
  SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  formatSyncAggregateKey,
  parseSyncAggregateKey,
  type SyncActionKind,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncEntityType,
} from '@/src/services/sync/outboxContracts';
import type { SyncWorkplaceSettingsPayload } from '@/src/services/sync/workplaceSettingsSyncPayload';
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import {
  decodeSyncAccount,
  decodeSyncAccountMatcher,
  decodeSyncAccountMetadata,
  decodeSyncBudget,
  decodeSyncBudgetScope,
  decodeSyncInboxPatch,
  decodeSyncInboxRecord,
  decodeSyncJournalMetadata,
  decodeSyncPerson,
  decodeSyncPersonAccount,
  decodeSyncPlannedPayment,
  decodeSyncWorkplaceSettings,
  decodeSyncJournal,
  decodeSyncTransaction,
  decodeSyncWorkplace,
} from '@/src/services/sync/syncRowDecoders';
import type { WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export {
  addAggregateKeyToIdCollection,
  checkAggregateExistsActive,
  createEmptyEntityIdCollection as createEmptyIdCollection,
  loadTargetedSyncEntities as loadTargetedConflictEntities,
  type LoadedSyncEntities as LoadedConflictEntities,
  type SyncEntityIdCollection as EntityIdCollection,
};
export interface StoredProposedActionEnvelope {
  actionId?: string;
  kind: SyncActionKind;
  primaryAggregateKey?: SyncAggregateKey;
  aggregateKeys?: SyncAggregateKey[];
  baseRevisions?: SyncBaseRevisions;
  dependencies?: SyncAggregateKey[];
  payload: Record<string, unknown>;
  auditEvents?: SyncAuditEventPayload[];
  clientEditedAt?: number;
}

export interface ConflictResolutionContextSnapshot {
  workplaceId: WorkplaceId;
  conflictId: string;
  aggregateKey: SyncAggregateKey;
  entityType: SyncConflictEntityType;
  entityId: string;
  conflictReason: SyncConflictReason;
  acceptedRevision: number;
  acceptedState: Record<string, unknown>;
  proposedActionKind: SyncActionKind;
  proposedAction: StoredProposedActionEnvelope;
}

export interface PreparedKeepMineProposal {
  kind: SyncActionKind;
  primaryAggregateKey: SyncAggregateKey;
  aggregateKeys: SyncAggregateKey[];
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  payload: Record<string, unknown>;
  auditEvents: SyncAuditEventPayload[];
  localAuditEventsToCreate: SyncAuditEventPayload[];
  clientEditedAt: number;
}

export interface LocalApplySideEffects {
  ops: Model[];
  stagedActiveOverrides: Map<SyncAggregateKey, boolean>;
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuildRequests: BalanceRebuildRequest[];
}

export interface SyncConflictEntityOperation {
  readonly entityType: SyncConflictEntityType;
  collectTargetIds(conflict: ConflictResolutionContextSnapshot, ids: SyncEntityIdCollection): void;
  prepareKeepMineProposal(
    conflict: ConflictResolutionContextSnapshot,
    loaded: LoadedSyncEntities,
    knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
    nowMs: number,
  ): PreparedKeepMineProposal;
  prepareLocalApplyForProposal(
    workplaceId: WorkplaceId,
    proposal: PreparedKeepMineProposal,
    loaded: LoadedSyncEntities,
  ): LocalApplySideEffects;
  prepareLocalApplyForAcceptedState(
    workplaceId: WorkplaceId,
    conflict: ConflictResolutionContextSnapshot,
    loaded: LoadedSyncEntities,
  ): LocalApplySideEffects;
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function emptySideEffects(): LocalApplySideEffects {
  return {
    ops: [],
    stagedActiveOverrides: new Map(),
    updatedSettings: null,
    rebuildRequests: [],
  };
}

function buildRebasedBaseRevisions(
  conflict: ConflictResolutionContextSnapshot,
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
): SyncBaseRevisions {
  const next: SyncBaseRevisions = {};
  for (const [key, rev] of Object.entries(conflict.proposedAction.baseRevisions ?? {})) {
    next[parseSyncAggregateKey(key)] = rev;
  }
  // Always rebase the conflicted aggregate to the conflict's acceptedRevision (the revision the user reviewed).
  next[conflict.aggregateKey] = conflict.acceptedRevision;
  for (const key of conflict.proposedAction.aggregateKeys ?? []) {
    if (key !== conflict.aggregateKey && !(key in next)) {
      next[key] = knownRevisions[key] ?? null;
    }
  }
  return next;
}

function baseProposalFields(
  conflict: ConflictResolutionContextSnapshot,
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
  nowMs: number,
  overridePayload?: Record<string, unknown>,
  extraAuditEvents: SyncAuditEventPayload[] = [],
): PreparedKeepMineProposal {
  const proposed = conflict.proposedAction;
  const primaryAggregateKey = proposed.primaryAggregateKey ?? conflict.aggregateKey;
  const aggregateKeys = [
    ...new Set([primaryAggregateKey, conflict.aggregateKey, ...(proposed.aggregateKeys ?? [])]),
  ];
  const existingAudits = Array.isArray(proposed.auditEvents) ? proposed.auditEvents : [];
  const auditById = new Map<string, SyncAuditEventPayload>();
  for (const ev of [...existingAudits, ...extraAuditEvents]) {
    if (!auditById.has(ev.id)) auditById.set(ev.id, ev);
  }
  return {
    kind: proposed.kind,
    primaryAggregateKey,
    aggregateKeys,
    baseRevisions: buildRebasedBaseRevisions(conflict, knownRevisions),
    dependencies: [...new Set(proposed.dependencies ?? [])],
    payload: overridePayload ?? cloneJson(proposed.payload),
    auditEvents: [...auditById.values()],
    localAuditEventsToCreate: extraAuditEvents,
    clientEditedAt: nowMs,
  };
}

function prepareSoftDeleteReinstateProposal(
  conflict: ConflictResolutionContextSnapshot,
  knownRevisions: Readonly<Record<SyncAggregateKey, number>>,
  nowMs: number,
  payloadKey: string,
): PreparedKeepMineProposal {
  const payload = cloneJson(conflict.proposedAction.payload);
  const entity = payload[payloadKey];
  if (conflict.conflictReason === 'accepted_deletion' && isObject(entity)) {
    entity.deletedAt = null;
    entity.updatedAt = nowMs;
  }
  return baseProposalFields(conflict, knownRevisions, nowMs, payload);
}

function findAcceptedPayload<T extends { id: string }>(
  accepted: Record<string, unknown>,
  singularKey: string,
  pluralKey: string,
  entityId: string,
  decode: (value: unknown) => T,
): T | undefined {
  const singular = accepted[singularKey];
  if (isObject(singular)) return decode(singular);
  const plural = accepted[pluralKey];
  const match = Array.isArray(plural)
    ? plural.find(item => isObject(item) && item.id === entityId)
    : undefined;
  return match === undefined ? undefined : decode(match);
}

function applyAcceptedSoftDeletable<T extends { id: string }, M extends Model>(params: {
  workplaceId: WorkplaceId;
  conflict: ConflictResolutionContextSnapshot;
  singularKey: string;
  pluralKey: string;
  decode: (value: unknown) => T;
  existingById: ReadonlyMap<string, M>;
  stage: (workplaceId: WorkplaceId, item: T, fx: LocalApplySideEffects) => void;
  deletedAtOverride?: number | null;
}): LocalApplySideEffects {
  const fx = emptySideEffects();
  const item = findAcceptedPayload<T>(
    params.conflict.acceptedState,
    params.singularKey,
    params.pluralKey,
    params.conflict.entityId,
    params.decode,
  );
  if (item) {
    params.stage(params.workplaceId, item, fx);
  } else if (params.conflict.acceptedState.deleted === true) {
    const existing = params.existingById.get(params.conflict.entityId);
    if (existing) {
      const deletedAt =
        params.deletedAtOverride !== undefined ? params.deletedAtOverride : Date.now();
      fx.ops.push(
        existing.prepareUpdate(row => {
          setTimestamps(row, { deletedAt });
        }),
      );
    }
    fx.stagedActiveOverrides.set(params.conflict.aggregateKey, false);
  }
  return fx;
}

// --- Entity staging helpers ---

function stageBundle(
  workplaceId: WorkplaceId,
  bundle: SyncEntityBundle,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  const applied = applySyncEntityBundle({
    workplaceId,
    bundle,
    loaded,
    onTransaction: (tx, existing) => {
      fx.rebuildRequests.push({
        workplaceId,
        accountId: tx.accountId,
        fromDate: tx.transactionDate,
      });
      if (existing && existing.accountId !== tx.accountId) {
        fx.rebuildRequests.push({
          workplaceId,
          accountId: existing.accountId,
          fromDate: existing.transactionDate,
        });
      }
    },
  });
  fx.ops.push(...applied.ops);
  if (applied.updatedSettings) fx.updatedSettings = applied.updatedSettings;
}

function stageWorkplaceFromObject(
  workplaceId: WorkplaceId,
  source: Record<string, unknown>,
  loaded: LoadedSyncEntities,
): LocalApplySideEffects {
  const fx = emptySideEffects();
  const wp = source.workplace ? decodeSyncWorkplace(source.workplace) : undefined;
  if (wp && loaded.workplace) {
    stageBundle(workplaceId, { workplace: wp }, loaded, fx);
    fx.stagedActiveOverrides.set(formatSyncAggregateKey('workplace', workplaceId), true);
  }
  return fx;
}

function stageWorkplaceSettingsFromObject(
  workplaceId: WorkplaceId,
  source: Record<string, unknown>,
  loaded: LoadedSyncEntities,
): LocalApplySideEffects {
  const fx = emptySideEffects();
  const ws = source.workplaceSettings
    ? decodeSyncWorkplaceSettings(source.workplaceSettings)
    : undefined;
  if (ws) {
    stageBundle(workplaceId, { workplaceSettings: ws }, loaded, fx);
    fx.stagedActiveOverrides.set(formatSyncAggregateKey('workplace_settings', workplaceId), true);
  }
  return fx;
}

function stageAccountPayload(
  workplaceId: WorkplaceId,
  acc: SyncAccountPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { accounts: [acc] }, loaded, fx);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('account', acc.id), acc.deletedAt === null);
}

function stageAccountMetadataPayload(
  workplaceId: WorkplaceId,
  meta: SyncAccountMetadataPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { accountMetadata: [meta] }, loaded, fx);
}

function stageAccountMatcherPayload(
  workplaceId: WorkplaceId,
  matcher: SyncAccountMatcherPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { accountMatchers: [matcher] }, loaded, fx);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('account_matcher', matcher.id), true);
}

function stageJournalPayload(
  workplaceId: WorkplaceId,
  jrn: SyncJournalPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { journals: [jrn] }, loaded, fx);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('journal', jrn.id), jrn.deletedAt === null);
}

function stageJournalMetadataPayload(
  workplaceId: WorkplaceId,
  meta: SyncJournalMetadataPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { journalMetadata: [meta] }, loaded, fx);
}

function stageTransactionPayload(
  workplaceId: WorkplaceId,
  tx: SyncTransactionPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { transactions: [tx] }, loaded, fx);
}

function stagePlannedPaymentPayload(
  workplaceId: WorkplaceId,
  plan: SyncPlannedPaymentPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { plannedPayments: [plan] }, loaded, fx);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('planned_payment', plan.id),
    plan.deletedAt === null,
  );
}

function stagePersonPayload(
  workplaceId: WorkplaceId,
  person: SyncPersonPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { people: [person] }, loaded, fx);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('person', person.id),
    person.deletedAt === null,
  );
}

function stagePersonAccountPayload(
  workplaceId: WorkplaceId,
  link: SyncPersonAccountPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { personAccounts: [link] }, loaded, fx);
  fx.stagedActiveOverrides.set(
    formatSyncAggregateKey('person_account', link.id),
    link.deletedAt === null,
  );
}

function stageInboxRecordPayload(
  workplaceId: WorkplaceId,
  inbox: SyncInboxRecordPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { inboxRecords: [inbox] }, loaded, fx);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('inbox_record', inbox.id), true);
}

function stageBudgetAndScopes(
  workplaceId: WorkplaceId,
  budget: SyncBudgetPayload,
  scopes: readonly SyncBudgetScopePayload[],
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  stageBundle(workplaceId, { budgets: [budget] }, loaded, fx);
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('budget', budget.id), true);

  const incomingScopeIds = new Set(scopes.map(s => s.id));
  for (const oldScope of loaded.budgetScopesByBudgetId.get(budget.id) ?? []) {
    if (!incomingScopeIds.has(oldScope.id)) {
      fx.ops.push(oldScope.prepareDestroyPermanently());
    }
  }
  if (scopes.length > 0) {
    stageBundle(workplaceId, { budgetScopes: scopes }, loaded, fx);
  }
}

// --- Typed Operation Map covering every synced entity aggregate ---

const SYNC_CONFLICT_ENTITY_OPERATIONS: Record<SyncConflictEntityType, SyncConflictEntityOperation> =
  {
    workplace: {
      entityType: 'workplace',
      collectTargetIds(_conflict, ids) {
        ids.needWorkplace = true;
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return baseProposalFields(conflict, knownRevisions, nowMs);
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        return stageWorkplaceFromObject(workplaceId, proposal.payload, loaded);
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        return stageWorkplaceFromObject(workplaceId, conflict.acceptedState, loaded);
      },
    },

    workplace_settings: {
      entityType: 'workplace_settings',
      collectTargetIds(_conflict, ids) {
        ids.needSettings = true;
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return baseProposalFields(conflict, knownRevisions, nowMs);
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        return stageWorkplaceSettingsFromObject(workplaceId, proposal.payload, loaded);
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        return stageWorkplaceSettingsFromObject(workplaceId, conflict.acceptedState, loaded);
      },
    },

    account: {
      entityType: 'account',
      collectTargetIds(conflict, ids) {
        ids.accountIds.add(conflict.entityId);
        ids.accountMetaAccountIds.add(conflict.entityId);
        const payload = conflict.proposedAction.payload;
        if (isObject(payload.account) && typeof payload.account.id === 'string') {
          ids.accountIds.add(payload.account.id);
          ids.accountMetaAccountIds.add(payload.account.id);
        }
        if (Array.isArray(payload.accounts)) {
          for (const a of payload.accounts) {
            if (isObject(a) && typeof a.id === 'string') ids.accountIds.add(a.id);
          }
        }
        if (isObject(payload.openingJournal) && typeof payload.openingJournal.id === 'string') {
          ids.journalIds.add(payload.openingJournal.id);
          ids.journalChildrenJournalIds.add(payload.openingJournal.id);
        }
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return prepareSoftDeleteReinstateProposal(conflict, knownRevisions, nowMs, 'account');
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        const p = proposal.payload;
        if (isObject(p.account)) {
          const acc = decodeSyncAccount(p.account);
          stageAccountPayload(workplaceId, acc, loaded, fx);
          if (isObject(p.metadata)) {
            stageAccountMetadataPayload(
              workplaceId,
              decodeSyncAccountMetadata(p.metadata),
              loaded,
              fx,
            );
          } else if ('metadata' in p && p.metadata === null) {
            for (const meta of loaded.accountMetaByAccountId.get(acc.id) ?? []) {
              fx.ops.push(meta.prepareDestroyPermanently());
            }
          }
        }
        if (Array.isArray(p.accounts)) {
          for (const acc of p.accounts.map(decodeSyncAccount)) {
            stageAccountPayload(workplaceId, acc, loaded, fx);
          }
        }
        if (isObject(p.openingBalancesAccount)) {
          stageAccountPayload(workplaceId, decodeSyncAccount(p.openingBalancesAccount), loaded, fx);
        }
        if (isObject(p.openingJournal)) {
          stageJournalPayload(workplaceId, decodeSyncJournal(p.openingJournal), loaded, fx);
        }
        if (Array.isArray(p.openingTransactions)) {
          for (const tx of p.openingTransactions.map(decodeSyncTransaction)) {
            stageTransactionPayload(workplaceId, tx, loaded, fx);
          }
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        return applyAcceptedSoftDeletable({
          workplaceId,
          conflict,
          singularKey: 'account',
          decode: decodeSyncAccount,
          pluralKey: 'accounts',
          existingById: loaded.accountsById,
          stage: (wpId, acc: SyncAccountPayload, fx) => stageAccountPayload(wpId, acc, loaded, fx),
          deletedAtOverride: conflict.acceptedRevision > 0 ? Date.now() : null,
        });
      },
    },

    account_matcher: {
      entityType: 'account_matcher',
      collectTargetIds(conflict, ids) {
        ids.matcherIds.add(conflict.entityId);
        const payload = conflict.proposedAction.payload;
        if (
          isObject(payload.accountMatcher) &&
          typeof payload.accountMatcher.accountId === 'string'
        ) {
          ids.accountIds.add(payload.accountMatcher.accountId);
        }
      },
      prepareKeepMineProposal(conflict, loaded, knownRevisions, nowMs) {
        const payload = cloneJson(conflict.proposedAction.payload);
        if (isObject(payload.accountMatcher)) {
          const accountId = payload.accountMatcher.accountId as string;
          const account = loaded.accountsById.get(accountId);
          if (!account || isRowSoftDeleted(account)) {
            throw new SyncConflictInvariantError(
              `Cannot reinstate or apply account matcher ${conflict.entityId}: account ${accountId} is missing or deleted`,
            );
          }
          payload.accountMatcher.updatedAt = nowMs;
        }
        return baseProposalFields(conflict, knownRevisions, nowMs, payload);
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        const p = proposal.payload;
        if (proposal.kind === 'account_matcher.delete') {
          const id = (p.tombstone as { entityId?: string } | undefined)?.entityId;
          if (id) {
            const existing = loaded.matchersById.get(id);
            if (existing) fx.ops.push(existing.prepareDestroyPermanently());
            fx.stagedActiveOverrides.set(formatSyncAggregateKey('account_matcher', id), false);
          }
        } else if (isObject(p.accountMatcher)) {
          stageAccountMatcherPayload(
            workplaceId,
            decodeSyncAccountMatcher(p.accountMatcher),
            loaded,
            fx,
          );
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        const fx = emptySideEffects();
        if (conflict.acceptedState.deleted === true) {
          const existing = loaded.matchersById.get(conflict.entityId);
          if (existing) fx.ops.push(existing.prepareDestroyPermanently());
          fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
          return fx;
        }
        const matcher = findAcceptedPayload(
          conflict.acceptedState,
          'accountMatcher',
          'accountMatchers',
          conflict.entityId,
          decodeSyncAccountMatcher,
        );
        if (matcher) {
          stageAccountMatcherPayload(workplaceId, matcher, loaded, fx);
        }
        return fx;
      },
    },

    budget: {
      entityType: 'budget',
      collectTargetIds(conflict, ids) {
        ids.budgetIds.add(conflict.entityId);
        ids.budgetScopeBudgetIds.add(conflict.entityId);
        const payload = conflict.proposedAction.payload;
        if (isObject(payload.budget) && Array.isArray(payload.budget.assetAccountIds)) {
          for (const id of payload.budget.assetAccountIds) {
            if (typeof id === 'string') ids.accountIds.add(id);
          }
        }
        if (Array.isArray(payload.budgetScopes)) {
          for (const s of payload.budgetScopes) {
            if (isObject(s) && typeof s.accountId === 'string') ids.accountIds.add(s.accountId);
          }
        }
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        const payload = cloneJson(conflict.proposedAction.payload);
        if (isObject(payload.budget)) {
          payload.budget.updatedAt = nowMs;
        }
        return baseProposalFields(conflict, knownRevisions, nowMs, payload);
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        const p = proposal.payload;
        if (proposal.kind === 'budget.delete') {
          const id = (p.tombstone as { entityId?: string } | undefined)?.entityId;
          if (id) {
            const existing = loaded.budgetsById.get(id);
            if (existing) fx.ops.push(existing.prepareDestroyPermanently());
            for (const scope of loaded.budgetScopesByBudgetId.get(id) ?? []) {
              fx.ops.push(scope.prepareDestroyPermanently());
            }
            fx.stagedActiveOverrides.set(formatSyncAggregateKey('budget', id), false);
          }
        } else if (isObject(p.budget)) {
          stageBudgetAndScopes(
            workplaceId,
            decodeSyncBudget(p.budget),
            Array.isArray(p.budgetScopes) ? p.budgetScopes.map(decodeSyncBudgetScope) : [],
            loaded,
            fx,
          );
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        const fx = emptySideEffects();
        const accepted = conflict.acceptedState;
        if (accepted.deleted === true) {
          const existing = loaded.budgetsById.get(conflict.entityId);
          if (existing) fx.ops.push(existing.prepareDestroyPermanently());
          for (const scope of loaded.budgetScopesByBudgetId.get(conflict.entityId) ?? []) {
            fx.ops.push(scope.prepareDestroyPermanently());
          }
          fx.stagedActiveOverrides.set(conflict.aggregateKey, false);
          return fx;
        }
        const budget = findAcceptedPayload(
          accepted,
          'budget',
          'budgets',
          conflict.entityId,
          decodeSyncBudget,
        );
        if (budget) {
          const scopes = Array.isArray(accepted.budgetScopes)
            ? accepted.budgetScopes.map(decodeSyncBudgetScope)
            : [];
          stageBudgetAndScopes(workplaceId, budget, scopes, loaded, fx);
        }
        return fx;
      },
    },

    planned_payment: {
      entityType: 'planned_payment',
      collectTargetIds(conflict, ids) {
        ids.planIds.add(conflict.entityId);
        const payload = conflict.proposedAction.payload;
        if (isObject(payload.plannedPayment)) {
          if (typeof payload.plannedPayment.fromAccountId === 'string') {
            ids.accountIds.add(payload.plannedPayment.fromAccountId);
          }
          if (typeof payload.plannedPayment.toAccountId === 'string') {
            ids.accountIds.add(payload.plannedPayment.toAccountId);
          }
        }
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return prepareSoftDeleteReinstateProposal(
          conflict,
          knownRevisions,
          nowMs,
          'plannedPayment',
        );
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        if (isObject(proposal.payload.plannedPayment)) {
          stagePlannedPaymentPayload(
            workplaceId,
            decodeSyncPlannedPayment(proposal.payload.plannedPayment),
            loaded,
            fx,
          );
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        return applyAcceptedSoftDeletable({
          workplaceId,
          conflict,
          singularKey: 'plannedPayment',
          decode: decodeSyncPlannedPayment,
          pluralKey: 'plannedPayments',
          existingById: loaded.plansById,
          stage: (wpId, plan: SyncPlannedPaymentPayload, fx) => {
            stagePlannedPaymentPayload(wpId, plan, loaded, fx);
          },
        });
      },
    },

    journal: createJournalConflictOperation({
      baseProposalFields,
      stageJournalPayload,
      stageTransactionPayload,
    }),

    person: {
      entityType: 'person',
      collectTargetIds(conflict, ids) {
        ids.personIds.add(conflict.entityId);
        const p = conflict.proposedAction.payload;
        if (isObject(p.personAccount) && typeof p.personAccount.id === 'string') {
          ids.personAccountIds.add(p.personAccount.id);
        }
        if (isObject(p.account) && typeof p.account.id === 'string') {
          ids.accountIds.add(p.account.id);
        }
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return prepareSoftDeleteReinstateProposal(conflict, knownRevisions, nowMs, 'person');
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        const p = proposal.payload;
        if (isObject(p.account)) {
          stageAccountPayload(workplaceId, decodeSyncAccount(p.account), loaded, fx);
        }
        if (isObject(p.person)) {
          stagePersonPayload(workplaceId, decodeSyncPerson(p.person), loaded, fx);
        }
        if (isObject(p.personAccount)) {
          stagePersonAccountPayload(
            workplaceId,
            decodeSyncPersonAccount(p.personAccount),
            loaded,
            fx,
          );
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        return applyAcceptedSoftDeletable({
          workplaceId,
          conflict,
          singularKey: 'person',
          decode: decodeSyncPerson,
          pluralKey: 'people',
          existingById: loaded.peopleById,
          stage: (wpId, person: SyncPersonPayload, fx) => {
            stagePersonPayload(wpId, person, loaded, fx);
          },
        });
      },
    },

    person_account: {
      entityType: 'person_account',
      collectTargetIds(conflict, ids) {
        ids.personAccountIds.add(conflict.entityId);
        const p = conflict.proposedAction.payload;
        if (isObject(p.personAccount)) {
          if (typeof p.personAccount.personId === 'string') {
            ids.personIds.add(p.personAccount.personId);
          }
          if (typeof p.personAccount.accountId === 'string') {
            ids.accountIds.add(p.personAccount.accountId);
          }
        }
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return prepareSoftDeleteReinstateProposal(conflict, knownRevisions, nowMs, 'personAccount');
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        if (isObject(proposal.payload.personAccount)) {
          stagePersonAccountPayload(
            workplaceId,
            decodeSyncPersonAccount(proposal.payload.personAccount),
            loaded,
            fx,
          );
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        return applyAcceptedSoftDeletable({
          workplaceId,
          conflict,
          singularKey: 'personAccount',
          decode: decodeSyncPersonAccount,
          pluralKey: 'personAccounts',
          existingById: loaded.personAccountsById,
          stage: (wpId, link: SyncPersonAccountPayload, fx) => {
            stagePersonAccountPayload(wpId, link, loaded, fx);
          },
        });
      },
    },

    inbox_record: {
      entityType: 'inbox_record',
      collectTargetIds(conflict, ids) {
        ids.inboxIds.add(conflict.entityId);
        const p = conflict.proposedAction.payload;
        if (isObject(p.inboxRecord) && typeof p.inboxRecord.linkedJournalId === 'string') {
          ids.journalIds.add(p.inboxRecord.linkedJournalId);
        }
      },
      prepareKeepMineProposal(conflict, _loaded, knownRevisions, nowMs) {
        return baseProposalFields(conflict, knownRevisions, nowMs);
      },
      prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
        const fx = emptySideEffects();
        const p = proposal.payload;
        if (isObject(p.inboxRecord)) {
          stageInboxRecordPayload(workplaceId, decodeSyncInboxRecord(p.inboxRecord), loaded, fx);
        }
        if (isObject(p.journalMetadata)) {
          stageJournalMetadataPayload(
            workplaceId,
            decodeSyncJournalMetadata(p.journalMetadata),
            loaded,
            fx,
          );
        }
        return fx;
      },
      prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
        const fx = emptySideEffects();
        const accepted = conflict.acceptedState;
        const rawInbox = isObject(accepted.inboxRecord)
          ? accepted.inboxRecord
          : Array.isArray(accepted.inboxRecords)
            ? accepted.inboxRecords.find(item => isObject(item) && item.id === conflict.entityId)
            : undefined;
        if (rawInbox && 'deviceSourceId' in rawInbox) {
          stageInboxRecordPayload(workplaceId, decodeSyncInboxRecord(rawInbox), loaded, fx);
        } else if (rawInbox) {
          const inbox = decodeSyncInboxPatch(rawInbox);
          if (inbox.id !== conflict.entityId) {
            throw new SyncConflictInvariantError('Inbox id mismatch');
          }
          const existing = loaded.inboxById.get(conflict.entityId);
          if (existing) {
            fx.ops.push(
              existing.prepareUpdate(row => {
                row.processingStatus = inbox.processingStatus;
                row.linkedJournalId = inbox.linkedJournalId ?? undefined;
                setTimestamps(row, { updatedAt: inbox.updatedAt });
              }),
            );
          }
        }
        return fx;
      },
    },
  };

export function getConflictEntityOperation(
  entityType: SyncEntityType | string,
  actionKind?: string,
): SyncConflictEntityOperation {
  const validType = assertConflictEligible(entityType, actionKind);
  return SYNC_CONFLICT_ENTITY_OPERATIONS[validType];
}
