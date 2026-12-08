import type { BalanceRebuildRequest } from '@/src/data/repositories/BalanceRebuildIntentRepository';
import type AuditLog from '@/src/data/models/AuditLog';
import {
  prepareSettingsFromPayload,
  prepareSyncedAccount,
  prepareSyncedAccountMatcher,
  prepareSyncedAccountMetadata,
  prepareSyncedAuditLog,
  prepareSyncedBudget,
  prepareSyncedBudgetScope,
  prepareSyncedInboxRecord,
  prepareSyncedJournal,
  prepareSyncedJournalMetadata,
  prepareSyncedOpenItem,
  prepareSyncedPerson,
  prepareSyncedPersonAccount,
  prepareSyncedPlannedPayment,
  prepareSyncedSettlement,
  prepareSyncedTransaction,
  prepareSyncedWorkplaceCreate,
  prepareSyncedWorkplaceUpdate,
} from '@/src/data/repositories/syncRecordWriters';
import { toProjectableSyncedSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import type { LoadedSyncRecords } from '@/src/data/repositories/syncEntityStore';
import type { SyncAuditEventPayload, SyncRecordKey } from '@/src/domain/sync/keys';
import { splitRecordKey } from '@/src/domain/sync/keys';
import type { SyncRecordPayload } from '@/src/domain/sync/recordCodec';
import type {
  SyncAccountPayload,
  SyncAccountMatcherPayload,
  SyncBudgetPayload,
  SyncInboxRecordPayload,
  SyncJournalPayload,
  SyncOpenItemPayload,
  SyncPersonAccountPayload,
  SyncPersonPayload,
  SyncPlannedPaymentPayload,
  SyncSettlementAllocationPayload,
  SyncWorkplacePayload,
  SyncWorkplaceSettingsPayload,
} from '@/src/domain/sync/records';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { Model } from '@nozbe/watermelondb';

export interface SyncRecordApplyInput {
  recordKey: SyncRecordKey;
  deleted: boolean;
  payload: SyncRecordPayload | null;
}

export interface ApplySyncRecordsResult {
  ops: Model[];
  updatedSettings: SyncWorkplaceSettingsPayload | null;
  rebuilds: BalanceRebuildRequest[];
}

function destroy(ops: Model[], rows: readonly Model[] | undefined): void {
  for (const row of rows ?? []) ops.push(row.prepareDestroyPermanently());
}

function track(rebuilds: Map<string, number>, accountId: string, date: number): void {
  const current = rebuilds.get(accountId);
  rebuilds.set(accountId, current === undefined ? date : Math.min(current, date));
}

export function applySyncRecords(params: {
  workplaceId: WorkplaceId;
  records: readonly SyncRecordApplyInput[];
  loaded: LoadedSyncRecords;
  createWorkplaceIfMissing?: boolean;
}): ApplySyncRecordsResult {
  const ops: Model[] = [];
  const rebuilds = new Map<string, number>();
  let updatedSettings: SyncWorkplaceSettingsPayload | null = null;
  const seen = new Set<string>();

  let workplaceRecord: SyncRecordApplyInput | undefined;
  let settingsRecord: SyncRecordApplyInput | undefined;
  for (const record of params.records) {
    const { entityType } = splitRecordKey(record.recordKey);
    if (entityType === 'workplace' && !workplaceRecord) workplaceRecord = record;
    else if (entityType === 'workplace_settings' && !settingsRecord) settingsRecord = record;
  }
  const serializedSettings: string | null | undefined = settingsRecord
    ? settingsRecord.deleted
      ? null
      : (() => {
          const payload = settingsRecord.payload as SyncWorkplaceSettingsPayload;
          updatedSettings = payload;
          return JSON.stringify(toProjectableSyncedSettings(payload));
        })()
    : undefined;
  if (workplaceRecord && !workplaceRecord.deleted) {
    const payload = workplaceRecord.payload as SyncWorkplacePayload;
    const existing = params.loaded.workplace;
    if (existing) {
      ops.push(
        prepareSyncedWorkplaceUpdate(
          existing,
          payload.name,
          payload.icon,
          payload.defaultCurrencyCode,
          payload.updatedAt,
          serializedSettings,
        ),
      );
    } else if (params.createWorkplaceIfMissing) {
      ops.push(
        prepareSyncedWorkplaceCreate(
          payload.id,
          payload.name,
          payload.icon,
          payload.defaultCurrencyCode,
          payload.createdAt,
          payload.updatedAt,
          serializedSettings,
        ),
      );
    }
  } else if (settingsRecord && params.loaded.workplace) {
    if (settingsRecord.deleted) {
      ops.push(
        params.loaded.workplace.prepareUpdate(row => {
          row.settingsJson = undefined;
        }),
      );
    } else {
      ops.push(
        prepareSettingsFromPayload(
          params.loaded.workplace,
          settingsRecord.payload as SyncWorkplaceSettingsPayload,
        ),
      );
    }
  }

  for (const record of params.records) {
    if (seen.has(record.recordKey)) continue;
    seen.add(record.recordKey);
    const { entityType, entityId } = splitRecordKey(record.recordKey);
    switch (entityType) {
      case 'workplace':
      case 'workplace_settings':
        break;
      case 'account': {
        const existingMeta = params.loaded.metadataByAccount.get(entityId) ?? [];
        if (record.deleted) {
          const account = params.loaded.accounts.get(entityId);
          if (account) destroy(ops, [account]);
          destroy(ops, existingMeta);
          break;
        }
        const payload = record.payload as SyncAccountPayload;
        ops.push(
          prepareSyncedAccount(params.loaded.accounts.get(entityId), params.workplaceId, payload),
        );
        if (!payload.metadata) destroy(ops, existingMeta);
        else {
          destroy(
            ops,
            existingMeta.filter(row => row.id !== payload.metadata?.id),
          );
          ops.push(
            prepareSyncedAccountMetadata(
              existingMeta.find(row => row.id === payload.metadata?.id),
              params.workplaceId,
              payload.id,
              payload.metadata,
            ),
          );
        }
        break;
      }
      case 'account_matcher': {
        const existing = params.loaded.matchers.get(entityId);
        if (record.deleted) {
          if (existing) destroy(ops, [existing]);
          break;
        }
        ops.push(
          prepareSyncedAccountMatcher(
            existing,
            params.workplaceId,
            record.payload as SyncAccountMatcherPayload,
          ),
        );
        break;
      }
      case 'budget': {
        const existingScopes = params.loaded.scopesByBudget.get(entityId) ?? [];
        if (record.deleted) {
          const budget = params.loaded.budgets.get(entityId);
          if (budget) destroy(ops, [budget]);
          destroy(ops, existingScopes);
          break;
        }
        const payload = record.payload as SyncBudgetPayload;
        ops.push(
          prepareSyncedBudget(params.loaded.budgets.get(entityId), params.workplaceId, payload),
        );
        const incoming = new Set(payload.scopes.map(scope => scope.id));
        destroy(
          ops,
          existingScopes.filter(scope => !incoming.has(scope.id)),
        );
        for (const scope of payload.scopes) {
          ops.push(
            prepareSyncedBudgetScope(
              existingScopes.find(row => row.id === scope.id),
              params.workplaceId,
              payload.id,
              scope,
            ),
          );
        }
        break;
      }
      case 'planned_payment': {
        if (record.deleted) {
          const plan = params.loaded.plans.get(entityId);
          if (plan) destroy(ops, [plan]);
          break;
        }
        ops.push(
          prepareSyncedPlannedPayment(
            params.loaded.plans.get(entityId),
            params.workplaceId,
            record.payload as SyncPlannedPaymentPayload,
          ),
        );
        break;
      }
      case 'journal': {
        const existingTransactions = params.loaded.transactionsByJournal.get(entityId) ?? [];
        const existingMetadata = params.loaded.metadataByJournal.get(entityId) ?? [];
        for (const transaction of existingTransactions) {
          track(rebuilds, transaction.accountId, transaction.transactionDate);
        }
        if (record.deleted) {
          const journal = params.loaded.journals.get(entityId);
          if (journal) destroy(ops, [journal]);
          destroy(ops, existingTransactions);
          destroy(ops, existingMetadata);
          break;
        }
        const payload = record.payload as SyncJournalPayload;
        for (const transaction of payload.transactions) {
          track(rebuilds, transaction.accountId, transaction.transactionDate);
        }
        ops.push(
          prepareSyncedJournal(params.loaded.journals.get(entityId), params.workplaceId, payload),
        );
        const incoming = new Set(payload.transactions.map(transaction => transaction.id));
        destroy(
          ops,
          existingTransactions.filter(transaction => !incoming.has(transaction.id)),
        );
        for (const transaction of payload.transactions) {
          ops.push(
            prepareSyncedTransaction(
              existingTransactions.find(row => row.id === transaction.id),
              params.workplaceId,
              payload.id,
              transaction,
            ),
          );
        }
        if (!payload.metadata) destroy(ops, existingMetadata);
        else {
          destroy(
            ops,
            existingMetadata.filter(row => row.id !== payload.metadata?.id),
          );
          ops.push(
            prepareSyncedJournalMetadata(
              existingMetadata.find(row => row.id === payload.metadata?.id),
              params.workplaceId,
              payload.id,
              payload.metadata,
            ),
          );
        }
        break;
      }
      case 'person': {
        if (record.deleted) {
          const person = params.loaded.people.get(entityId);
          if (person) destroy(ops, [person]);
          break;
        }
        ops.push(
          prepareSyncedPerson(
            params.loaded.people.get(entityId),
            params.workplaceId,
            record.payload as SyncPersonPayload,
          ),
        );
        break;
      }
      case 'person_account': {
        if (record.deleted) {
          const link = params.loaded.personAccounts.get(entityId);
          if (link) destroy(ops, [link]);
          break;
        }
        ops.push(
          prepareSyncedPersonAccount(
            params.loaded.personAccounts.get(entityId),
            params.workplaceId,
            record.payload as SyncPersonAccountPayload,
          ),
        );
        break;
      }
      case 'open_item': {
        if (record.deleted) {
          const item = params.loaded.openItems.get(entityId);
          if (item) destroy(ops, [item]);
          break;
        }
        ops.push(
          prepareSyncedOpenItem(
            params.loaded.openItems.get(entityId),
            params.workplaceId,
            record.payload as SyncOpenItemPayload,
          ),
        );
        break;
      }
      case 'settlement_allocation': {
        if (record.deleted) {
          const allocation = params.loaded.settlements.get(entityId);
          if (allocation) destroy(ops, [allocation]);
          break;
        }
        ops.push(
          prepareSyncedSettlement(
            params.loaded.settlements.get(entityId),
            params.workplaceId,
            record.payload as SyncSettlementAllocationPayload,
          ),
        );
        break;
      }
      case 'inbox_record': {
        if (record.deleted) {
          const inbox = params.loaded.inbox.get(entityId);
          if (inbox) destroy(ops, [inbox]);
          break;
        }
        ops.push(
          prepareSyncedInboxRecord(
            params.loaded.inbox.get(entityId),
            params.workplaceId,
            record.payload as SyncInboxRecordPayload,
          ),
        );
        break;
      }
      default: {
        const exhaustive: never = entityType;
        throw new Error(`Unsupported sync record ${exhaustive}`);
      }
    }
  }

  return {
    ops,
    updatedSettings,
    rebuilds: [...rebuilds].map(([accountId, fromDate]) => ({
      workplaceId: params.workplaceId,
      accountId: accountId as AccountId,
      fromDate,
    })),
  };
}

export function prepareMissingAuditLogs(
  workplaceId: WorkplaceId,
  audits: readonly SyncAuditEventPayload[],
  existingAudits: ReadonlyMap<string, AuditLog>,
): Model[] {
  const operations: Model[] = [];
  const seen = new Set<string>();
  for (const audit of audits) {
    if (seen.has(audit.id)) continue;
    seen.add(audit.id);

    const existing = existingAudits.get(audit.id);
    if (!existing) {
      operations.push(prepareSyncedAuditLog(workplaceId, audit));
      continue;
    }

    // Null may mean unknown or deleted; only non-null server values fill gaps.
    const actingUserId = existing.actingUserId ?? audit.actingUserId ?? null;
    const originDeviceId = existing.originDeviceId ?? audit.originDeviceId ?? null;
    if (
      actingUserId !== existing.actingUserId ||
      originDeviceId !== existing.originDeviceId
    ) {
      operations.push(
        existing.prepareUpdate(row => {
          row.actingUserId = actingUserId;
          row.originDeviceId = originDeviceId;
        }),
      );
    }
  }
  return operations;
}
