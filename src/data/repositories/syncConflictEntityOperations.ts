import {
  validatePartialSyncInboxRecord,
  validateSyncAccountMatcherPayload,
  validateSyncAccountMetadataPayload,
  validateSyncAccountPayload,
  validateSyncBudgetPayload,
  validateSyncBudgetScopePayload,
  validateSyncInboxRecordPayload,
  validateSyncJournalMetadataPayload,
  validateSyncJournalPayload,
  validateSyncPersonAccountPayload,
  validateSyncPersonPayload,
  validateSyncPlannedPaymentPayload,
  validateSyncTransactionPayload,
  validateSyncWorkplacePayload,
  validateSyncWorkplaceSettingsPayload,
} from '@/src/services/sync/contractValidator';
import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import {
  isRowSoftDeleted,
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
  prepareSyncedBudget,
  prepareSyncedBudgetScope,
  prepareSyncedInboxRecord,
  prepareSyncedJournal,
  prepareSyncedJournalMetadata,
  prepareSyncedPerson,
  prepareSyncedPersonAccount,
  prepareSyncedPlannedPayment,
  prepareSyncedTransaction,
  setTimestamps,
} from '@/src/data/repositories/syncEntityRowPrep';
import {
  addAggregateKeyToIdCollection,
  checkAggregateExistsActive,
  createEmptyEntityIdCollection,
  loadTargetedSyncEntities,
  type LoadedSyncEntities,
  type SyncEntityIdCollection,
} from '@/src/data/repositories/syncEntityStore';
import { createJournalConflictOperation } from '@/src/data/repositories/syncConflictJournalOperations';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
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
import type {
  SyncPersonAccountPayload,
  SyncPersonPayload,
} from '@/src/services/sync/personSyncPayload';
import {
  normalizeSyncedWorkplaceSettings,
  type SyncWorkplaceSettingsPayload,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function emptySideEffects(): LocalApplySideEffects {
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
  validate: (raw: unknown) => T,
): T | undefined {
  if (isObject(accepted[singularKey])) {
    return validate(accepted[singularKey]);
  }
  if (Array.isArray(accepted[pluralKey])) {
    return accepted[pluralKey].map(validate).find(item => item.id === entityId);
  }
  return undefined;
}

function applyAcceptedSoftDeletable<T extends { id: string }, M extends Model>(params: {
  workplaceId: WorkplaceId;
  conflict: ConflictResolutionContextSnapshot;
  singularKey: string;
  pluralKey: string;
  validate: (raw: unknown) => T;
  existingById: ReadonlyMap<string, M>;
  stage: (workplaceId: WorkplaceId, item: T, fx: LocalApplySideEffects) => void;
  deletedAtOverride?: number | null;
}): LocalApplySideEffects {
  const fx = emptySideEffects();
  const item = findAcceptedPayload(
    params.conflict.acceptedState,
    params.singularKey,
    params.pluralKey,
    params.conflict.entityId,
    params.validate,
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

function stageWorkplaceFromObject(
  workplaceId: WorkplaceId,
  source: Record<string, unknown>,
  loaded: LoadedSyncEntities,
): LocalApplySideEffects {
  const fx = emptySideEffects();
  const wp = source.workplace ? validateSyncWorkplacePayload(source.workplace) : undefined;
  if (wp && loaded.workplace) {
    fx.ops.push(
      loaded.workplace.prepareUpdate(row => {
        row.name = wp.name;
        row.icon = wp.icon;
        row.defaultCurrencyCode = wp.defaultCurrencyCode;
        setTimestamps(row, { updatedAt: wp.updatedAt });
      }),
    );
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
    ? validateSyncWorkplaceSettingsPayload(source.workplaceSettings)
    : undefined;
  if (ws) {
    fx.updatedSettings = ws;
    fx.ops.push(
      workplaceSettingsRepository.prepareUpsertSync(
        workplaceId,
        loaded.workplaceSettings,
        normalizeSyncedWorkplaceSettings({
          ...ws,
          automaticTransactionCapture: ws.automaticTransactionCapture ?? undefined,
        }),
      ),
    );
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
  fx.ops.push(prepareSyncedAccount(loaded.accountsById.get(acc.id), workplaceId, acc));
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('account', acc.id), acc.deletedAt === null);
}

function stageJournalPayload(
  workplaceId: WorkplaceId,
  jrn: SyncJournalPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  fx.ops.push(prepareSyncedJournal(loaded.journalsById.get(jrn.id), workplaceId, jrn));
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('journal', jrn.id), jrn.deletedAt === null);
}

function stageTransactionPayload(
  workplaceId: WorkplaceId,
  tx: SyncTransactionPayload,
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  const existing = loaded.txById.get(tx.id);
  fx.rebuildRequests.push({ workplaceId, accountId: tx.accountId, fromDate: tx.transactionDate });
  if (existing && existing.accountId !== tx.accountId) {
    fx.rebuildRequests.push({
      workplaceId,
      accountId: existing.accountId,
      fromDate: existing.transactionDate,
    });
  }
  fx.ops.push(prepareSyncedTransaction(existing, workplaceId, tx));
}

function stageBudgetAndScopes(
  workplaceId: WorkplaceId,
  budget: SyncBudgetPayload,
  scopes: readonly SyncBudgetScopePayload[],
  loaded: LoadedSyncEntities,
  fx: LocalApplySideEffects,
): void {
  fx.ops.push(prepareSyncedBudget(loaded.budgetsById.get(budget.id), workplaceId, budget));
  fx.stagedActiveOverrides.set(formatSyncAggregateKey('budget', budget.id), true);

  const incomingScopeIds = new Set(scopes.map(s => s.id));
  for (const oldScope of loaded.budgetScopesByBudgetId.get(budget.id) ?? []) {
    if (!incomingScopeIds.has(oldScope.id)) {
      fx.ops.push(oldScope.prepareDestroyPermanently());
    }
  }
  for (const scope of scopes) {
    fx.ops.push(
      prepareSyncedBudgetScope(loaded.budgetScopesById.get(scope.id), workplaceId, scope),
    );
  }
}

// --- Typed Operation Map covering every synced entity aggregate ---

export const SYNC_CONFLICT_ENTITY_OPERATIONS: Record<
  SyncConflictEntityType,
  SyncConflictEntityOperation
> = {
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
        const acc = validateSyncAccountPayload(p.account);
        stageAccountPayload(workplaceId, acc, loaded, fx);
        if (isObject(p.metadata)) {
          const meta: SyncAccountMetadataPayload = validateSyncAccountMetadataPayload(p.metadata);
          fx.ops.push(
            prepareSyncedAccountMetadata(loaded.accountMetaById.get(meta.id), workplaceId, meta),
          );
        } else if ('metadata' in p && p.metadata === null) {
          for (const meta of loaded.accountMetaByAccountId.get(acc.id) ?? []) {
            fx.ops.push(meta.prepareDestroyPermanently());
          }
        }
      }
      if (Array.isArray(p.accounts)) {
        for (const acc of p.accounts.map(validateSyncAccountPayload)) {
          stageAccountPayload(workplaceId, acc, loaded, fx);
        }
      }
      if (isObject(p.openingBalancesAccount)) {
        stageAccountPayload(
          workplaceId,
          validateSyncAccountPayload(p.openingBalancesAccount),
          loaded,
          fx,
        );
      }
      if (isObject(p.openingJournal)) {
        stageJournalPayload(workplaceId, validateSyncJournalPayload(p.openingJournal), loaded, fx);
      }
      if (Array.isArray(p.openingTransactions)) {
        for (const tx of p.openingTransactions.map(validateSyncTransactionPayload)) {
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
        pluralKey: 'accounts',
        validate: validateSyncAccountPayload,
        existingById: loaded.accountsById,
        stage: (wpId, acc, fx) => stageAccountPayload(wpId, acc, loaded, fx),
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
        const matcher: SyncAccountMatcherPayload = validateSyncAccountMatcherPayload(
          p.accountMatcher,
        );
        fx.ops.push(
          prepareSyncedAccountMatcher(loaded.matchersById.get(matcher.id), workplaceId, matcher),
        );
        fx.stagedActiveOverrides.set(formatSyncAggregateKey('account_matcher', matcher.id), true);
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
        validateSyncAccountMatcherPayload,
      );
      if (matcher) {
        fx.ops.push(
          prepareSyncedAccountMatcher(loaded.matchersById.get(matcher.id), workplaceId, matcher),
        );
        fx.stagedActiveOverrides.set(formatSyncAggregateKey('account_matcher', matcher.id), true);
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
          validateSyncBudgetPayload(p.budget),
          (Array.isArray(p.budgetScopes) ? p.budgetScopes : []).map(validateSyncBudgetScopePayload),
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
        validateSyncBudgetPayload,
      );
      if (budget) {
        const scopes = Array.isArray(accepted.budgetScopes)
          ? accepted.budgetScopes.map(validateSyncBudgetScopePayload)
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
      return prepareSoftDeleteReinstateProposal(conflict, knownRevisions, nowMs, 'plannedPayment');
    },
    prepareLocalApplyForProposal(workplaceId, proposal, loaded) {
      const fx = emptySideEffects();
      if (isObject(proposal.payload.plannedPayment)) {
        const plan: SyncPlannedPaymentPayload = validateSyncPlannedPaymentPayload(
          proposal.payload.plannedPayment,
        );
        fx.ops.push(prepareSyncedPlannedPayment(loaded.plansById.get(plan.id), workplaceId, plan));
        fx.stagedActiveOverrides.set(
          formatSyncAggregateKey('planned_payment', plan.id),
          plan.deletedAt === null,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      return applyAcceptedSoftDeletable({
        workplaceId,
        conflict,
        singularKey: 'plannedPayment',
        pluralKey: 'plannedPayments',
        validate: validateSyncPlannedPaymentPayload,
        existingById: loaded.plansById,
        stage: (wpId, plan, fx) => {
          fx.ops.push(prepareSyncedPlannedPayment(loaded.plansById.get(plan.id), wpId, plan));
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('planned_payment', plan.id),
            plan.deletedAt === null,
          );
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
        stageAccountPayload(workplaceId, validateSyncAccountPayload(p.account), loaded, fx);
      }
      if (isObject(p.person)) {
        const person: SyncPersonPayload = validateSyncPersonPayload(p.person);
        fx.ops.push(prepareSyncedPerson(loaded.peopleById.get(person.id), workplaceId, person));
        fx.stagedActiveOverrides.set(
          formatSyncAggregateKey('person', person.id),
          person.deletedAt === null,
        );
      }
      if (isObject(p.personAccount)) {
        const link: SyncPersonAccountPayload = validateSyncPersonAccountPayload(p.personAccount);
        fx.ops.push(
          prepareSyncedPersonAccount(loaded.personAccountsById.get(link.id), workplaceId, link),
        );
        fx.stagedActiveOverrides.set(
          formatSyncAggregateKey('person_account', link.id),
          link.deletedAt === null,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      return applyAcceptedSoftDeletable({
        workplaceId,
        conflict,
        singularKey: 'person',
        pluralKey: 'people',
        validate: validateSyncPersonPayload,
        existingById: loaded.peopleById,
        stage: (wpId, person, fx) => {
          fx.ops.push(prepareSyncedPerson(loaded.peopleById.get(person.id), wpId, person));
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('person', person.id),
            person.deletedAt === null,
          );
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
        const link = validateSyncPersonAccountPayload(proposal.payload.personAccount);
        fx.ops.push(
          prepareSyncedPersonAccount(loaded.personAccountsById.get(link.id), workplaceId, link),
        );
        fx.stagedActiveOverrides.set(
          formatSyncAggregateKey('person_account', link.id),
          link.deletedAt === null,
        );
      }
      return fx;
    },
    prepareLocalApplyForAcceptedState(workplaceId, conflict, loaded) {
      return applyAcceptedSoftDeletable({
        workplaceId,
        conflict,
        singularKey: 'personAccount',
        pluralKey: 'personAccounts',
        validate: validateSyncPersonAccountPayload,
        existingById: loaded.personAccountsById,
        stage: (wpId, link, fx) => {
          fx.ops.push(
            prepareSyncedPersonAccount(loaded.personAccountsById.get(link.id), wpId, link),
          );
          fx.stagedActiveOverrides.set(
            formatSyncAggregateKey('person_account', link.id),
            link.deletedAt === null,
          );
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
        const inbox: SyncInboxRecordPayload = validateSyncInboxRecordPayload(p.inboxRecord);
        fx.ops.push(prepareSyncedInboxRecord(loaded.inboxById.get(inbox.id), workplaceId, inbox));
        fx.stagedActiveOverrides.set(formatSyncAggregateKey('inbox_record', inbox.id), true);
      }
      if (isObject(p.journalMetadata)) {
        const meta = validateSyncJournalMetadataPayload(p.journalMetadata);
        fx.ops.push(
          prepareSyncedJournalMetadata(loaded.journalMetaById.get(meta.id), workplaceId, meta),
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
        const inbox = validateSyncInboxRecordPayload(rawInbox);
        fx.ops.push(prepareSyncedInboxRecord(loaded.inboxById.get(inbox.id), workplaceId, inbox));
        fx.stagedActiveOverrides.set(formatSyncAggregateKey('inbox_record', inbox.id), true);
      } else if (rawInbox) {
        const inbox = validatePartialSyncInboxRecord(rawInbox);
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
