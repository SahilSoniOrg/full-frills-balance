import type {
  SyncAccountMatcherDeletePayload,
  SyncAccountMatcherUpsertPayload,
} from '@/src/services/sync/accountMatcherSyncPayload';
import type {
  SyncAccountDeletePayload,
  SyncAccountMatcherPayload,
  SyncAccountMergePayload,
  SyncAccountMetadataPayload,
  SyncAccountPayload,
  SyncAccountRecoverPayload,
  SyncAccountTreeUpdatePayload,
  SyncAccountUpsertPayload,
  SyncBudgetPayload,
  SyncBudgetScopePayload,
  SyncPlannedPaymentPayload,
} from '@/src/services/sync/accountSyncPayload';
import type {
  SyncBudgetDeletePayload,
  SyncBudgetUpsertPayload,
} from '@/src/services/sync/budgetSyncPayload';
import {
  SYNC_CONTRACT_VERSION,
  SyncContractValidationError,
  SyncContractVersionUnsupportedError,
} from '@/src/services/sync/contracts';
import {
  isEmailAuditChanges,
  isExcludedRawSyncKey,
  type SyncInboxRecordPayload,
  type SyncJournalDeletePayload,
  type SyncJournalMergePayload,
  type SyncJournalMetadataPayload,
  type SyncJournalPayload,
  type SyncJournalPlanAttachPayload,
  type SyncJournalRecoverPayload,
  type SyncJournalReversePayload,
  type SyncJournalStatusUpdatePayload,
  type SyncJournalUndoPlanAttachPayload,
  type SyncJournalUpsertPayload,
  type SyncOpenItemPayload,
  type SyncPlannedPaymentCursorPayload,
  type SyncPlannedPaymentOccurrenceSettlePayload,
  type SyncSettlementAllocationPayload,
  type SyncTransactionPayload,
} from '@/src/services/sync/journalSyncPayload';
import {
  parseSyncActionId,
  parseSyncActionKind,
  parseSyncAggregateKey,
  parseSyncBaseRevisions,
  parseSyncHardDeleteTombstone,
  SYNC_ENTITY_TYPES,
  type SyncActionId,
  type SyncActionKind,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
  type SyncBaseRevisions,
  type SyncEntityType,
} from '@/src/services/sync/outboxContracts';
import type {
  SyncPersonAccountLinkPayload,
  SyncPersonAccountPayload,
  SyncPersonAccountUnlinkPayload,
  SyncPersonCreateLinkedPayload,
  SyncPersonPayload,
  SyncPersonUpsertPayload,
} from '@/src/services/sync/personSyncPayload';
import type {
  SyncPlannedPaymentDeletePayload,
  SyncPlannedPaymentUpsertPayload,
} from '@/src/services/sync/plannedPaymentSyncPayload';
import type {
  SyncWorkplaceSettingsPayload,
  SyncWorkplaceSettingsUpdatePayload,
} from '@/src/services/sync/workplaceSettingsSyncPayload';
import type {
  SyncWorkplacePayload,
  SyncWorkplaceUpdatePayload,
} from '@/src/services/sync/workplaceSyncPayload';
import {
  AccountSubtype,
  AccountType,
  AuditAction,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';

export const SYNC_SNAPSHOT_ENTITY_KEYS = [
  'workplace',
  'workplaceSettings',
  'accounts',
  'accountMetadata',
  'accountMatchers',
  'budgets',
  'budgetScopes',
  'plannedPayments',
  'journals',
  'transactions',
  'journalMetadata',
  'people',
  'personAccounts',
  'openItems',
  'settlementAllocations',
  'transactionInboxRecords',
  'auditLogs',
] as const;

export type SyncSnapshotEntityKey = (typeof SYNC_SNAPSHOT_ENTITY_KEYS)[number];

export interface SyncWorkplaceSnapshotPayload {
  workplace: SyncWorkplacePayload;
  workplaceSettings: SyncWorkplaceSettingsPayload;
  accounts: SyncAccountPayload[];
  accountMetadata: SyncAccountMetadataPayload[];
  accountMatchers: SyncAccountMatcherPayload[];
  budgets: SyncBudgetPayload[];
  budgetScopes: SyncBudgetScopePayload[];
  plannedPayments: SyncPlannedPaymentPayload[];
  journals: SyncJournalPayload[];
  transactions: SyncTransactionPayload[];
  journalMetadata: SyncJournalMetadataPayload[];
  people: SyncPersonPayload[];
  personAccounts: SyncPersonAccountPayload[];
  openItems: SyncOpenItemPayload[];
  settlementAllocations: SyncSettlementAllocationPayload[];
  transactionInboxRecords: SyncInboxRecordPayload[];
  auditLogs: SyncAuditEventPayload[];
}

export interface SyncPublishRequestPayload {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  clientSchemaVersion: number;
  clientAppVersion: string;
  idempotencyKey: string;
  originDeviceId: string;
  clientPublishedAt: number;
  snapshot: SyncWorkplaceSnapshotPayload;
}

export interface SyncActionEnvelope {
  actionId: SyncActionId;
  kind: SyncActionKind;
  clientEditedAt: number;
  baseRevisions: SyncBaseRevisions;
  dependencies: SyncAggregateKey[];
  payload: unknown;
  auditEvents: SyncAuditEventPayload[];
}

export interface SyncPushRequestPayload {
  contractVersion: typeof SYNC_CONTRACT_VERSION;
  clientSchemaVersion: number;
  originDeviceId: string;
  actions: SyncActionEnvelope[];
}

export interface SyncInboxRecordUpsertPayload {
  inboxRecord: SyncInboxRecordPayload;
  journalMetadata?: SyncJournalMetadataPayload | null;
}

export interface SyncAuditAppendPayload {
  auditEvents?: SyncAuditEventPayload[];
}

const ACCOUNT_TYPES = new Set<string>(Object.values(AccountType));
const ACCOUNT_SUBTYPES = new Set<string>(Object.values(AccountSubtype));
const TRANSACTION_TYPES = new Set<string>(Object.values(TransactionType));
const SYNCED_JOURNAL_STATUSES = new Set<string>([
  JournalStatus.POSTED,
  JournalStatus.REVERSED,
  JournalStatus.PLANNED,
  JournalStatus.SKIPPED,
  JournalStatus.PAUSED,
]);
const JOURNAL_DISPLAY_TYPES = new Set<string>(Object.values(JournalDisplayType));
const PLANNED_PAYMENT_INTERVALS = new Set<string>(Object.values(PlannedPaymentInterval));
const PLANNED_PAYMENT_STATUSES = new Set<string>(Object.values(PlannedPaymentStatus));
const PLANNED_PAYMENT_FX_MODES = new Set<string>(['automatic', 'fixed', 'manual']);
const INBOX_PARSE_STATUSES = new Set<string>(Object.values(InboxParseStatus));
const INBOX_PROCESSING_STATUSES = new Set<string>(Object.values(InboxProcessingStatus));
const TRANSACTION_DIRECTIONS = new Set<string>(Object.values(TransactionDirection));
const AUDIT_ACTIONS = new Set<string>(Object.values(AuditAction));
const SYNCED_AUDIT_ENTITY_TYPES = new Set<string>([
  'workplace',
  'workplace_settings',
  'account',
  'account_matcher',
  'budget',
  'planned_payment',
  'journal',
  'transaction',
  'person',
  'person_account',
  'open_item',
  'settlement_allocation',
  'transaction_inbox_record',
]);

function fail(message: string): never {
  throw new SyncContractValidationError(message);
}

function asRecord(
  value: unknown,
  label: string,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`Expected object for ${label}`);
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      fail(`Unexpected field "${key}" on ${label}`);
    }
  }
  return record;
}

function asArray<T>(
  value: unknown,
  label: string,
  validateItem: (item: unknown, itemLabel: string) => T,
): T[] {
  if (!Array.isArray(value)) fail(`Expected array for ${label}`);
  return value.map((item, index) => validateItem(item, `${label}[${index}]`));
}

function reqString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail(`Expected non-empty string for ${label}`);
  }
  return value;
}

function reqStringAllowEmpty(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    fail(`Expected string for ${label}`);
  }
  return value;
}

function optNullString(value: unknown, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') fail(`Expected string or null for ${label}`);
  return value;
}

function reqNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`Expected finite number for ${label}`);
  }
  return value;
}

function reqPositiveNumber(value: unknown, label: string): number {
  const result = reqNumber(value, label);
  if (result <= 0) fail(`Expected positive number for ${label}`);
  return result;
}

function optNullNumber(value: unknown, label: string): number | null {
  if (value === null) return null;
  return reqNumber(value, label);
}

function reqNonNegativeInt(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(`Expected non-negative safe integer for ${label}`);
  }
  return value;
}

function reqPositiveInt(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    fail(`Expected positive safe integer for ${label}`);
  }
  return value;
}

function optNullNonNegativeInt(value: unknown, label: string): number | null {
  if (value === null) return null;
  return reqNonNegativeInt(value, label);
}

function reqBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') fail(`Expected boolean for ${label}`);
  return value;
}

function optNullBoolean(value: unknown, label: string): boolean | null {
  if (value === null) return null;
  return reqBoolean(value, label);
}

function reqEnum(value: unknown, allowed: ReadonlySet<string>, label: string): string {
  if (typeof value !== 'string' || !allowed.has(value)) {
    fail(`Invalid enum value for ${label}`);
  }
  return value;
}

function assertNoExcludedJsonContent(value: unknown, path: string): void {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoExcludedJsonContent(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const record = value as Record<string, unknown>;
  for (const [key, entry] of Object.entries(record)) {
    if (isExcludedRawSyncKey(key)) {
      fail(`Excluded raw SMS/email key "${key}" at ${path}`);
    }
    const normalized = key.replace(/[_-]/g, '').toLowerCase();
    if (normalized === 'importsource' && entry === 'email') {
      fail(`Excluded email importSource at ${path}.${key}`);
    }
    if (normalized === 'transactioncapture' && typeof entry === 'object' && entry !== null) {
      const capture = entry as Record<string, unknown>;
      if (Array.isArray(capture.sources)) {
        for (let i = 0; i < capture.sources.length; i++) {
          const source = capture.sources[i];
          if (
            typeof source === 'object' &&
            source !== null &&
            (source as Record<string, unknown>).channel === 'email'
          ) {
            fail(`Excluded email capture source at ${path}.${key}.sources[${i}]`);
          }
        }
      }
    }
    assertNoExcludedJsonContent(entry, `${path}.${key}`);
  }
}

function validateSanitizedJsonString(
  value: unknown,
  label: string,
  nullable: boolean,
): string | null {
  if (value === null) {
    if (nullable) return null;
    fail(`Expected JSON string for ${label}`);
  }
  if (typeof value !== 'string') fail(`Expected JSON string for ${label}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    fail(`Invalid JSON string for ${label}`);
  }
  assertNoExcludedJsonContent(parsed, label);
  return value;
}

export function validateSyncContractVersion(value: unknown): typeof SYNC_CONTRACT_VERSION {
  if (value !== SYNC_CONTRACT_VERSION) {
    throw new SyncContractVersionUnsupportedError(
      `Unsupported sync contract version: ${String(value)}`,
    );
  }
  return SYNC_CONTRACT_VERSION;
}

export function validateSyncEntityType(value: unknown): SyncEntityType {
  if (typeof value !== 'string' || !SYNC_ENTITY_TYPES.some(item => item === value)) {
    fail(`Unknown sync entity type: ${String(value)}`);
  }
  return value as SyncEntityType;
}

export function validateSyncWorkplacePayload(
  value: unknown,
  label = 'workplace',
): SyncWorkplacePayload {
  const record = asRecord(value, label, [
    'id',
    'name',
    'icon',
    'defaultCurrencyCode',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.name, `${label}.name`);
  reqString(record.icon, `${label}.icon`);
  reqString(record.defaultCurrencyCode, `${label}.defaultCurrencyCode`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncWorkplacePayload['id'],
    name: record.name as SyncWorkplacePayload['name'],
    icon: record.icon as SyncWorkplacePayload['icon'],
    defaultCurrencyCode: record.defaultCurrencyCode as SyncWorkplacePayload['defaultCurrencyCode'],
    createdAt: record.createdAt as SyncWorkplacePayload['createdAt'],
    updatedAt: record.updatedAt as SyncWorkplacePayload['updatedAt'],
  };
}

export function validateSyncWorkplaceSettingsPayload(
  value: unknown,
  label = 'workplaceSettings',
): SyncWorkplaceSettingsPayload {
  const record = asRecord(value, label, [
    'workplaceId',
    'autoSettlePeopleBalances',
    'automaticTransactionCapture',
    'openCaptureMerchants',
    'captureDescriptionDefaults',
    'captureCategoryDefaults',
    'dismissedPatternIds',
    'accountMatcherSuppressions',
    'safeToSpendDays',
  ]);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqBoolean(record.autoSettlePeopleBalances, `${label}.autoSettlePeopleBalances`);
  if (record.automaticTransactionCapture !== null) {
    const capture = asRecord(
      record.automaticTransactionCapture,
      `${label}.automaticTransactionCapture`,
      ['enabled', 'enabledAt', 'uncategorizedAccountIds'],
    );
    reqBoolean(capture.enabled, `${label}.automaticTransactionCapture.enabled`);
    if (capture.enabledAt !== undefined) {
      reqPositiveNumber(capture.enabledAt, `${label}.automaticTransactionCapture.enabledAt`);
    }
    if (
      typeof capture.uncategorizedAccountIds !== 'object' ||
      capture.uncategorizedAccountIds === null ||
      Array.isArray(capture.uncategorizedAccountIds)
    ) {
      fail(`Expected record for ${label}.automaticTransactionCapture.uncategorizedAccountIds`);
    }
    for (const [roleKey, accountId] of Object.entries(
      capture.uncategorizedAccountIds as Record<string, unknown>,
    )) {
      if (!/^(expense|income):[A-Z]{3}$/.test(roleKey)) {
        fail(`Invalid uncategorizedAccountIds key "${roleKey}" on ${label}`);
      }
      reqString(
        accountId,
        `${label}.automaticTransactionCapture.uncategorizedAccountIds.${roleKey}`,
      );
    }
  }
  asArray(record.openCaptureMerchants, `${label}.openCaptureMerchants`, reqString);
  if (
    typeof record.captureDescriptionDefaults !== 'object' ||
    record.captureDescriptionDefaults === null ||
    Array.isArray(record.captureDescriptionDefaults)
  ) {
    fail(`Expected record for ${label}.captureDescriptionDefaults`);
  }
  for (const [merchant, desc] of Object.entries(
    record.captureDescriptionDefaults as Record<string, unknown>,
  )) {
    reqString(merchant, `${label}.captureDescriptionDefaults key`);
    reqString(desc, `${label}.captureDescriptionDefaults.${merchant}`);
  }
  asArray(record.captureCategoryDefaults, `${label}.captureCategoryDefaults`, (item, itemLabel) => {
    const row = asRecord(item, itemLabel, [
      'merchant',
      'financialAccountId',
      'kind',
      'currencyCode',
      'categoryAccountId',
      'conflictingCategoryAccountIds',
    ]);
    reqString(row.merchant, `${itemLabel}.merchant`);
    reqString(row.financialAccountId, `${itemLabel}.financialAccountId`);
    if (row.kind !== 'expense' && row.kind !== 'income') {
      fail(`Invalid kind on ${itemLabel}`);
    }
    reqString(row.currencyCode, `${itemLabel}.currencyCode`);
    reqString(row.categoryAccountId, `${itemLabel}.categoryAccountId`);
    if (row.conflictingCategoryAccountIds !== undefined) {
      asArray(
        row.conflictingCategoryAccountIds,
        `${itemLabel}.conflictingCategoryAccountIds`,
        reqString,
      );
    }
    return row;
  });
  asArray(record.dismissedPatternIds, `${label}.dismissedPatternIds`, reqString);
  asArray(
    record.accountMatcherSuppressions,
    `${label}.accountMatcherSuppressions`,
    (item, itemLabel) => {
      const row = asRecord(item, itemLabel, ['accountId', 'conditionsKey', 'reason']);
      reqString(row.accountId, `${itemLabel}.accountId`);
      reqStringAllowEmpty(row.conditionsKey, `${itemLabel}.conditionsKey`);
      if (row.reason !== 'dismissed' && row.reason !== 'forgotten') {
        fail(`Invalid suppression reason on ${itemLabel}`);
      }
      return row;
    },
  );
  if (
    record.safeToSpendDays !== 30 &&
    record.safeToSpendDays !== 60 &&
    record.safeToSpendDays !== 90
  ) {
    fail(`Invalid safeToSpendDays on ${label}`);
  }
  return {
    workplaceId: record.workplaceId as SyncWorkplaceSettingsPayload['workplaceId'],
    autoSettlePeopleBalances:
      record.autoSettlePeopleBalances as SyncWorkplaceSettingsPayload['autoSettlePeopleBalances'],
    automaticTransactionCapture:
      record.automaticTransactionCapture as SyncWorkplaceSettingsPayload['automaticTransactionCapture'],
    openCaptureMerchants:
      record.openCaptureMerchants as SyncWorkplaceSettingsPayload['openCaptureMerchants'],
    captureDescriptionDefaults:
      record.captureDescriptionDefaults as SyncWorkplaceSettingsPayload['captureDescriptionDefaults'],
    captureCategoryDefaults:
      record.captureCategoryDefaults as SyncWorkplaceSettingsPayload['captureCategoryDefaults'],
    dismissedPatternIds:
      record.dismissedPatternIds as SyncWorkplaceSettingsPayload['dismissedPatternIds'],
    accountMatcherSuppressions:
      record.accountMatcherSuppressions as SyncWorkplaceSettingsPayload['accountMatcherSuppressions'],
    safeToSpendDays: record.safeToSpendDays as SyncWorkplaceSettingsPayload['safeToSpendDays'],
  };
}

export function validateSyncAccountPayload(value: unknown, label = 'account'): SyncAccountPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'name',
    'accountType',
    'accountSubtype',
    'currencyCode',
    'parentAccountId',
    'description',
    'icon',
    'color',
    'orderNum',
    'reconciledAt',
    'archivedAt',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.name, `${label}.name`);
  reqEnum(record.accountType, ACCOUNT_TYPES, `${label}.accountType`);
  if (record.accountSubtype !== null) {
    reqEnum(record.accountSubtype, ACCOUNT_SUBTYPES, `${label}.accountSubtype`);
  }
  reqString(record.currencyCode, `${label}.currencyCode`);
  optNullString(record.parentAccountId, `${label}.parentAccountId`);
  optNullString(record.description, `${label}.description`);
  optNullString(record.icon, `${label}.icon`);
  optNullString(record.color, `${label}.color`);
  optNullNumber(record.orderNum, `${label}.orderNum`);
  optNullNonNegativeInt(record.reconciledAt, `${label}.reconciledAt`);
  optNullNonNegativeInt(record.archivedAt, `${label}.archivedAt`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncAccountPayload['id'],
    workplaceId: record.workplaceId as SyncAccountPayload['workplaceId'],
    name: record.name as SyncAccountPayload['name'],
    accountType: record.accountType as SyncAccountPayload['accountType'],
    accountSubtype: record.accountSubtype as SyncAccountPayload['accountSubtype'],
    currencyCode: record.currencyCode as SyncAccountPayload['currencyCode'],
    parentAccountId: record.parentAccountId as SyncAccountPayload['parentAccountId'],
    description: record.description as SyncAccountPayload['description'],
    icon: record.icon as SyncAccountPayload['icon'],
    color: record.color as SyncAccountPayload['color'],
    orderNum: record.orderNum as SyncAccountPayload['orderNum'],
    reconciledAt: record.reconciledAt as SyncAccountPayload['reconciledAt'],
    archivedAt: record.archivedAt as SyncAccountPayload['archivedAt'],
    createdAt: record.createdAt as SyncAccountPayload['createdAt'],
    updatedAt: record.updatedAt as SyncAccountPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncAccountPayload['deletedAt'],
  };
}

export function validateSyncAccountMetadataPayload(
  value: unknown,
  label = 'accountMetadata',
): SyncAccountMetadataPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'accountId',
    'statementDay',
    'dueDay',
    'minimumPaymentAmount',
    'minimumBalanceAmount',
    'creditLimitAmount',
    'aprBps',
    'emiDay',
    'loanTenureMonths',
    'autopayEnabled',
    'gracePeriodDays',
    'payFromAccountId',
    'minPaymentOnly',
    'minimumPaymentPercent',
    'notes',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.accountId, `${label}.accountId`);
  optNullNumber(record.statementDay, `${label}.statementDay`);
  optNullNumber(record.dueDay, `${label}.dueDay`);
  optNullNumber(record.minimumPaymentAmount, `${label}.minimumPaymentAmount`);
  optNullNumber(record.minimumBalanceAmount, `${label}.minimumBalanceAmount`);
  optNullNumber(record.creditLimitAmount, `${label}.creditLimitAmount`);
  optNullNumber(record.aprBps, `${label}.aprBps`);
  optNullNumber(record.emiDay, `${label}.emiDay`);
  optNullNumber(record.loanTenureMonths, `${label}.loanTenureMonths`);
  optNullBoolean(record.autopayEnabled, `${label}.autopayEnabled`);
  optNullNumber(record.gracePeriodDays, `${label}.gracePeriodDays`);
  optNullString(record.payFromAccountId, `${label}.payFromAccountId`);
  optNullBoolean(record.minPaymentOnly, `${label}.minPaymentOnly`);
  optNullNumber(record.minimumPaymentPercent, `${label}.minimumPaymentPercent`);
  optNullString(record.notes, `${label}.notes`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncAccountMetadataPayload['id'],
    workplaceId: record.workplaceId as SyncAccountMetadataPayload['workplaceId'],
    accountId: record.accountId as SyncAccountMetadataPayload['accountId'],
    statementDay: record.statementDay as SyncAccountMetadataPayload['statementDay'],
    dueDay: record.dueDay as SyncAccountMetadataPayload['dueDay'],
    minimumPaymentAmount:
      record.minimumPaymentAmount as SyncAccountMetadataPayload['minimumPaymentAmount'],
    minimumBalanceAmount:
      record.minimumBalanceAmount as SyncAccountMetadataPayload['minimumBalanceAmount'],
    creditLimitAmount: record.creditLimitAmount as SyncAccountMetadataPayload['creditLimitAmount'],
    aprBps: record.aprBps as SyncAccountMetadataPayload['aprBps'],
    emiDay: record.emiDay as SyncAccountMetadataPayload['emiDay'],
    loanTenureMonths: record.loanTenureMonths as SyncAccountMetadataPayload['loanTenureMonths'],
    autopayEnabled: record.autopayEnabled as SyncAccountMetadataPayload['autopayEnabled'],
    gracePeriodDays: record.gracePeriodDays as SyncAccountMetadataPayload['gracePeriodDays'],
    payFromAccountId: record.payFromAccountId as SyncAccountMetadataPayload['payFromAccountId'],
    minPaymentOnly: record.minPaymentOnly as SyncAccountMetadataPayload['minPaymentOnly'],
    minimumPaymentPercent:
      record.minimumPaymentPercent as SyncAccountMetadataPayload['minimumPaymentPercent'],
    notes: record.notes as SyncAccountMetadataPayload['notes'],
    createdAt: record.createdAt as SyncAccountMetadataPayload['createdAt'],
    updatedAt: record.updatedAt as SyncAccountMetadataPayload['updatedAt'],
  };
}

function validateAccountMatcherDefinitionJson(value: unknown, label: string): string {
  if (typeof value !== 'string') fail(`Expected JSON string for ${label}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    fail(`Invalid JSON string for ${label}`);
  }
  const def = asRecord(parsed, label, ['version', 'sender', 'body', 'flow']);
  if (def.version !== 1) fail(`Invalid matcher definition version on ${label}`);
  if (def.flow !== undefined && def.flow !== 'incoming' && def.flow !== 'outgoing') {
    fail(`Invalid matcher flow on ${label}`);
  }
  if (def.sender !== undefined) {
    if (typeof def.sender === 'string') {
      reqString(def.sender, `${label}.sender`);
    } else {
      const sender = asRecord(def.sender, `${label}.sender`, ['op', 'value']);
      if (sender.op !== 'contains') fail(`Invalid sender op on ${label}.sender`);
      reqString(sender.value, `${label}.sender.value`);
    }
  }
  if (def.body !== undefined) {
    const body = asRecord(def.body, `${label}.body`, ['kind', 'fragments', 'pattern']);
    if (body.kind === 'fragments') {
      if (body.pattern !== undefined) fail(`Unexpected field "pattern" on ${label}.body`);
      asArray(body.fragments, `${label}.body.fragments`, reqString);
    } else if (body.kind === 'regex') {
      if (body.fragments !== undefined) fail(`Unexpected field "fragments" on ${label}.body`);
      reqString(body.pattern, `${label}.body.pattern`);
    } else {
      fail(`Invalid body kind on ${label}.body`);
    }
  }
  return value;
}

export function validateSyncAccountMatcherPayload(
  value: unknown,
  label = 'accountMatcher',
): SyncAccountMatcherPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'accountId',
    'definitionJson',
    'conditionsKey',
    'isEnabled',
    'provenance',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.accountId, `${label}.accountId`);
  validateAccountMatcherDefinitionJson(record.definitionJson, `${label}.definitionJson`);
  reqString(record.conditionsKey, `${label}.conditionsKey`);
  reqBoolean(record.isEnabled, `${label}.isEnabled`);
  reqString(record.provenance, `${label}.provenance`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncAccountMatcherPayload['id'],
    workplaceId: record.workplaceId as SyncAccountMatcherPayload['workplaceId'],
    accountId: record.accountId as SyncAccountMatcherPayload['accountId'],
    definitionJson: record.definitionJson as SyncAccountMatcherPayload['definitionJson'],
    conditionsKey: record.conditionsKey as SyncAccountMatcherPayload['conditionsKey'],
    isEnabled: record.isEnabled as SyncAccountMatcherPayload['isEnabled'],
    provenance: record.provenance as SyncAccountMatcherPayload['provenance'],
    createdAt: record.createdAt as SyncAccountMatcherPayload['createdAt'],
    updatedAt: record.updatedAt as SyncAccountMatcherPayload['updatedAt'],
  };
}

export function validateSyncBudgetPayload(value: unknown, label = 'budget'): SyncBudgetPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'name',
    'amount',
    'currencyCode',
    'startMonth',
    'intervalType',
    'intervalN',
    'startDate',
    'recurrenceDay',
    'recurrenceMonth',
    'active',
    'assetAccountIds',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.name, `${label}.name`);
  reqNumber(record.amount, `${label}.amount`);
  reqString(record.currencyCode, `${label}.currencyCode`);
  reqString(record.startMonth, `${label}.startMonth`);
  reqString(record.intervalType, `${label}.intervalType`);
  reqPositiveInt(record.intervalN, `${label}.intervalN`);
  optNullNonNegativeInt(record.startDate, `${label}.startDate`);
  optNullNumber(record.recurrenceDay, `${label}.recurrenceDay`);
  optNullNumber(record.recurrenceMonth, `${label}.recurrenceMonth`);
  reqBoolean(record.active, `${label}.active`);
  asArray(record.assetAccountIds, `${label}.assetAccountIds`, reqString);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncBudgetPayload['id'],
    workplaceId: record.workplaceId as SyncBudgetPayload['workplaceId'],
    name: record.name as SyncBudgetPayload['name'],
    amount: record.amount as SyncBudgetPayload['amount'],
    currencyCode: record.currencyCode as SyncBudgetPayload['currencyCode'],
    startMonth: record.startMonth as SyncBudgetPayload['startMonth'],
    intervalType: record.intervalType as SyncBudgetPayload['intervalType'],
    intervalN: record.intervalN as SyncBudgetPayload['intervalN'],
    startDate: record.startDate as SyncBudgetPayload['startDate'],
    recurrenceDay: record.recurrenceDay as SyncBudgetPayload['recurrenceDay'],
    recurrenceMonth: record.recurrenceMonth as SyncBudgetPayload['recurrenceMonth'],
    active: record.active as SyncBudgetPayload['active'],
    assetAccountIds: record.assetAccountIds as SyncBudgetPayload['assetAccountIds'],
    createdAt: record.createdAt as SyncBudgetPayload['createdAt'],
    updatedAt: record.updatedAt as SyncBudgetPayload['updatedAt'],
  };
}

export function validateSyncBudgetScopePayload(
  value: unknown,
  label = 'budgetScope',
): SyncBudgetScopePayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'budgetId',
    'accountId',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.budgetId, `${label}.budgetId`);
  reqString(record.accountId, `${label}.accountId`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncBudgetScopePayload['id'],
    workplaceId: record.workplaceId as SyncBudgetScopePayload['workplaceId'],
    budgetId: record.budgetId as SyncBudgetScopePayload['budgetId'],
    accountId: record.accountId as SyncBudgetScopePayload['accountId'],
    createdAt: record.createdAt as SyncBudgetScopePayload['createdAt'],
    updatedAt: record.updatedAt as SyncBudgetScopePayload['updatedAt'],
  };
}

export function validateSyncPlannedPaymentPayload(
  value: unknown,
  label = 'plannedPayment',
): SyncPlannedPaymentPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'name',
    'description',
    'amount',
    'currencyCode',
    'fxMode',
    'destinationAmount',
    'fromAccountId',
    'toAccountId',
    'intervalN',
    'intervalType',
    'startDate',
    'endDate',
    'nextOccurrence',
    'status',
    'isAutoPost',
    'recurrenceDay',
    'recurrenceMonth',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.name, `${label}.name`);
  optNullString(record.description, `${label}.description`);
  reqNumber(record.amount, `${label}.amount`);
  reqString(record.currencyCode, `${label}.currencyCode`);
  if (record.fxMode !== null) {
    reqEnum(record.fxMode, PLANNED_PAYMENT_FX_MODES, `${label}.fxMode`);
  }
  optNullNumber(record.destinationAmount, `${label}.destinationAmount`);
  reqString(record.fromAccountId, `${label}.fromAccountId`);
  optNullString(record.toAccountId, `${label}.toAccountId`);
  reqPositiveInt(record.intervalN, `${label}.intervalN`);
  reqEnum(record.intervalType, PLANNED_PAYMENT_INTERVALS, `${label}.intervalType`);
  reqNonNegativeInt(record.startDate, `${label}.startDate`);
  optNullNonNegativeInt(record.endDate, `${label}.endDate`);
  reqNonNegativeInt(record.nextOccurrence, `${label}.nextOccurrence`);
  reqEnum(record.status, PLANNED_PAYMENT_STATUSES, `${label}.status`);
  reqBoolean(record.isAutoPost, `${label}.isAutoPost`);
  optNullNumber(record.recurrenceDay, `${label}.recurrenceDay`);
  optNullNumber(record.recurrenceMonth, `${label}.recurrenceMonth`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncPlannedPaymentPayload['id'],
    workplaceId: record.workplaceId as SyncPlannedPaymentPayload['workplaceId'],
    name: record.name as SyncPlannedPaymentPayload['name'],
    description: record.description as SyncPlannedPaymentPayload['description'],
    amount: record.amount as SyncPlannedPaymentPayload['amount'],
    currencyCode: record.currencyCode as SyncPlannedPaymentPayload['currencyCode'],
    fxMode: record.fxMode as SyncPlannedPaymentPayload['fxMode'],
    destinationAmount: record.destinationAmount as SyncPlannedPaymentPayload['destinationAmount'],
    fromAccountId: record.fromAccountId as SyncPlannedPaymentPayload['fromAccountId'],
    toAccountId: record.toAccountId as SyncPlannedPaymentPayload['toAccountId'],
    intervalN: record.intervalN as SyncPlannedPaymentPayload['intervalN'],
    intervalType: record.intervalType as SyncPlannedPaymentPayload['intervalType'],
    startDate: record.startDate as SyncPlannedPaymentPayload['startDate'],
    endDate: record.endDate as SyncPlannedPaymentPayload['endDate'],
    nextOccurrence: record.nextOccurrence as SyncPlannedPaymentPayload['nextOccurrence'],
    status: record.status as SyncPlannedPaymentPayload['status'],
    isAutoPost: record.isAutoPost as SyncPlannedPaymentPayload['isAutoPost'],
    recurrenceDay: record.recurrenceDay as SyncPlannedPaymentPayload['recurrenceDay'],
    recurrenceMonth: record.recurrenceMonth as SyncPlannedPaymentPayload['recurrenceMonth'],
    createdAt: record.createdAt as SyncPlannedPaymentPayload['createdAt'],
    updatedAt: record.updatedAt as SyncPlannedPaymentPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncPlannedPaymentPayload['deletedAt'],
  };
}

export function validateSyncPlannedPaymentCursorPayload(
  value: unknown,
  label = 'plannedPaymentCursor',
): SyncPlannedPaymentCursorPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'nextOccurrence',
    'status',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqNonNegativeInt(record.nextOccurrence, `${label}.nextOccurrence`);
  reqEnum(record.status, PLANNED_PAYMENT_STATUSES, `${label}.status`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncPlannedPaymentCursorPayload['id'],
    workplaceId: record.workplaceId as SyncPlannedPaymentCursorPayload['workplaceId'],
    nextOccurrence: record.nextOccurrence as SyncPlannedPaymentCursorPayload['nextOccurrence'],
    status: record.status as SyncPlannedPaymentCursorPayload['status'],
    updatedAt: record.updatedAt as SyncPlannedPaymentCursorPayload['updatedAt'],
  };
}

export function validatePartialSyncJournal(value: unknown): {
  id: string;
  status?: SyncJournalPayload['status'];
  deletedAt?: number | null;
  updatedAt?: number;
} {
  const record = asRecord(value, 'journal', [
    'id',
    'workplaceId',
    'status',
    'deletedAt',
    'updatedAt',
  ]);
  const id = reqString(record.id, 'journal.id');
  if (record.workplaceId !== undefined) reqString(record.workplaceId, 'journal.workplaceId');
  if (record.status !== undefined)
    reqEnum(record.status, SYNCED_JOURNAL_STATUSES, 'journal.status');
  if (record.updatedAt !== undefined) reqNonNegativeInt(record.updatedAt, 'journal.updatedAt');
  return {
    id,
    status: record.status as SyncJournalPayload['status'] | undefined,
    deletedAt:
      record.deletedAt === undefined
        ? undefined
        : optNullNonNegativeInt(record.deletedAt, 'journal.deletedAt'),
    updatedAt: record.updatedAt as number | undefined,
  };
}

export function validatePartialSyncInboxRecord(value: unknown): {
  id: string;
  processingStatus: InboxProcessingStatus;
  linkedJournalId: SyncInboxRecordPayload['linkedJournalId'];
  updatedAt: number;
} {
  const record = asRecord(value, 'inboxRecord', [
    'id',
    'workplaceId',
    'channel',
    'processingStatus',
    'linkedJournalId',
    'updatedAt',
  ]);
  const id = reqString(record.id, 'inboxRecord.id');
  reqString(record.workplaceId, 'inboxRecord.workplaceId');
  if (record.channel !== 'sms' && record.channel !== 'voice')
    fail('Excluded or invalid inbox channel');
  reqEnum(record.processingStatus, INBOX_PROCESSING_STATUSES, 'inboxRecord.processingStatus');
  const linkedJournalId = optNullString(record.linkedJournalId, 'inboxRecord.linkedJournalId');
  const updatedAt = reqNonNegativeInt(record.updatedAt, 'inboxRecord.updatedAt');
  return {
    id,
    processingStatus: record.processingStatus as InboxProcessingStatus,
    linkedJournalId: linkedJournalId as SyncInboxRecordPayload['linkedJournalId'],
    updatedAt,
  };
}

export function validateSyncJournalPayload(value: unknown, label = 'journal'): SyncJournalPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'journalDate',
    'description',
    'notes',
    'currencyCode',
    'status',
    'originalJournalId',
    'reversingJournalId',
    'plannedPaymentId',
    'totalAmount',
    'transactionCount',
    'displayType',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqNonNegativeInt(record.journalDate, `${label}.journalDate`);
  optNullString(record.description, `${label}.description`);
  optNullString(record.notes, `${label}.notes`);
  reqString(record.currencyCode, `${label}.currencyCode`);
  reqEnum(record.status, SYNCED_JOURNAL_STATUSES, `${label}.status`);
  optNullString(record.originalJournalId, `${label}.originalJournalId`);
  optNullString(record.reversingJournalId, `${label}.reversingJournalId`);
  optNullString(record.plannedPaymentId, `${label}.plannedPaymentId`);
  reqNumber(record.totalAmount, `${label}.totalAmount`);
  reqNonNegativeInt(record.transactionCount, `${label}.transactionCount`);
  reqEnum(record.displayType, JOURNAL_DISPLAY_TYPES, `${label}.displayType`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncJournalPayload['id'],
    workplaceId: record.workplaceId as SyncJournalPayload['workplaceId'],
    journalDate: record.journalDate as SyncJournalPayload['journalDate'],
    description: record.description as SyncJournalPayload['description'],
    notes: record.notes as SyncJournalPayload['notes'],
    currencyCode: record.currencyCode as SyncJournalPayload['currencyCode'],
    status: record.status as SyncJournalPayload['status'],
    originalJournalId: record.originalJournalId as SyncJournalPayload['originalJournalId'],
    reversingJournalId: record.reversingJournalId as SyncJournalPayload['reversingJournalId'],
    plannedPaymentId: record.plannedPaymentId as SyncJournalPayload['plannedPaymentId'],
    totalAmount: record.totalAmount as SyncJournalPayload['totalAmount'],
    transactionCount: record.transactionCount as SyncJournalPayload['transactionCount'],
    displayType: record.displayType as SyncJournalPayload['displayType'],
    createdAt: record.createdAt as SyncJournalPayload['createdAt'],
    updatedAt: record.updatedAt as SyncJournalPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncJournalPayload['deletedAt'],
  };
}

export function validateSyncTransactionPayload(
  value: unknown,
  label = 'transaction',
): SyncTransactionPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'journalId',
    'accountId',
    'amount',
    'transactionType',
    'currencyCode',
    'transactionDate',
    'notes',
    'exchangeRate',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.journalId, `${label}.journalId`);
  reqString(record.accountId, `${label}.accountId`);
  reqPositiveNumber(record.amount, `${label}.amount`);
  reqEnum(record.transactionType, TRANSACTION_TYPES, `${label}.transactionType`);
  reqString(record.currencyCode, `${label}.currencyCode`);
  reqNonNegativeInt(record.transactionDate, `${label}.transactionDate`);
  optNullString(record.notes, `${label}.notes`);
  optNullNumber(record.exchangeRate, `${label}.exchangeRate`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncTransactionPayload['id'],
    workplaceId: record.workplaceId as SyncTransactionPayload['workplaceId'],
    journalId: record.journalId as SyncTransactionPayload['journalId'],
    accountId: record.accountId as SyncTransactionPayload['accountId'],
    amount: record.amount as SyncTransactionPayload['amount'],
    transactionType: record.transactionType as SyncTransactionPayload['transactionType'],
    currencyCode: record.currencyCode as SyncTransactionPayload['currencyCode'],
    transactionDate: record.transactionDate as SyncTransactionPayload['transactionDate'],
    notes: record.notes as SyncTransactionPayload['notes'],
    exchangeRate: record.exchangeRate as SyncTransactionPayload['exchangeRate'],
    createdAt: record.createdAt as SyncTransactionPayload['createdAt'],
    updatedAt: record.updatedAt as SyncTransactionPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncTransactionPayload['deletedAt'],
  };
}

export function validateSyncJournalMetadataPayload(
  value: unknown,
  label = 'journalMetadata',
): SyncJournalMetadataPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'journalId',
    'importSource',
    'originalSmsId',
    'metadataJson',
    'referenceNumber',
    'captureReviewState',
    'hasHistoricalSmsEvidence',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.journalId, `${label}.journalId`);
  const importSource = optNullString(record.importSource, `${label}.importSource`);
  if (importSource === 'email') {
    fail(`Excluded email importSource on ${label}`);
  }
  optNullString(record.originalSmsId, `${label}.originalSmsId`);
  validateSanitizedJsonString(record.metadataJson, `${label}.metadataJson`, true);
  optNullString(record.referenceNumber, `${label}.referenceNumber`);
  optNullString(record.captureReviewState, `${label}.captureReviewState`);
  optNullBoolean(record.hasHistoricalSmsEvidence, `${label}.hasHistoricalSmsEvidence`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncJournalMetadataPayload['id'],
    workplaceId: record.workplaceId as SyncJournalMetadataPayload['workplaceId'],
    journalId: record.journalId as SyncJournalMetadataPayload['journalId'],
    importSource: record.importSource as SyncJournalMetadataPayload['importSource'],
    originalSmsId: record.originalSmsId as SyncJournalMetadataPayload['originalSmsId'],
    metadataJson: record.metadataJson as SyncJournalMetadataPayload['metadataJson'],
    referenceNumber: record.referenceNumber as SyncJournalMetadataPayload['referenceNumber'],
    captureReviewState:
      record.captureReviewState as SyncJournalMetadataPayload['captureReviewState'],
    hasHistoricalSmsEvidence:
      record.hasHistoricalSmsEvidence as SyncJournalMetadataPayload['hasHistoricalSmsEvidence'],
    createdAt: record.createdAt as SyncJournalMetadataPayload['createdAt'],
    updatedAt: record.updatedAt as SyncJournalMetadataPayload['updatedAt'],
  };
}

export function validateSyncPersonPayload(value: unknown, label = 'person'): SyncPersonPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'name',
    'notes',
    'icon',
    'color',
    'defaultCurrencyCode',
    'paymentHandle',
    'phone',
    'email',
    'isPinned',
    'archivedAt',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.name, `${label}.name`);
  optNullString(record.notes, `${label}.notes`);
  optNullString(record.icon, `${label}.icon`);
  optNullString(record.color, `${label}.color`);
  optNullString(record.defaultCurrencyCode, `${label}.defaultCurrencyCode`);
  optNullString(record.paymentHandle, `${label}.paymentHandle`);
  optNullString(record.phone, `${label}.phone`);
  optNullString(record.email, `${label}.email`);
  optNullBoolean(record.isPinned, `${label}.isPinned`);
  optNullNonNegativeInt(record.archivedAt, `${label}.archivedAt`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncPersonPayload['id'],
    workplaceId: record.workplaceId as SyncPersonPayload['workplaceId'],
    name: record.name as SyncPersonPayload['name'],
    notes: record.notes as SyncPersonPayload['notes'],
    icon: record.icon as SyncPersonPayload['icon'],
    color: record.color as SyncPersonPayload['color'],
    defaultCurrencyCode: record.defaultCurrencyCode as SyncPersonPayload['defaultCurrencyCode'],
    paymentHandle: record.paymentHandle as SyncPersonPayload['paymentHandle'],
    phone: record.phone as SyncPersonPayload['phone'],
    email: record.email as SyncPersonPayload['email'],
    isPinned: record.isPinned as SyncPersonPayload['isPinned'],
    archivedAt: record.archivedAt as SyncPersonPayload['archivedAt'],
    createdAt: record.createdAt as SyncPersonPayload['createdAt'],
    updatedAt: record.updatedAt as SyncPersonPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncPersonPayload['deletedAt'],
  };
}

export function validateSyncPersonAccountPayload(
  value: unknown,
  label = 'personAccount',
): SyncPersonAccountPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'personId',
    'accountId',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.personId, `${label}.personId`);
  reqString(record.accountId, `${label}.accountId`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncPersonAccountPayload['id'],
    workplaceId: record.workplaceId as SyncPersonAccountPayload['workplaceId'],
    personId: record.personId as SyncPersonAccountPayload['personId'],
    accountId: record.accountId as SyncPersonAccountPayload['accountId'],
    createdAt: record.createdAt as SyncPersonAccountPayload['createdAt'],
    updatedAt: record.updatedAt as SyncPersonAccountPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncPersonAccountPayload['deletedAt'],
  };
}

export function validateSyncOpenItemPayload(
  value: unknown,
  label = 'openItem',
): SyncOpenItemPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'personId',
    'originatingJournalId',
    'accountId',
    'direction',
    'originalAmount',
    'currencyCode',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.personId, `${label}.personId`);
  reqString(record.originatingJournalId, `${label}.originatingJournalId`);
  reqString(record.accountId, `${label}.accountId`);
  if (record.direction !== 'receivable' && record.direction !== 'payable') {
    fail(`Invalid direction on ${label}`);
  }
  reqPositiveNumber(record.originalAmount, `${label}.originalAmount`);
  reqString(record.currencyCode, `${label}.currencyCode`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncOpenItemPayload['id'],
    workplaceId: record.workplaceId as SyncOpenItemPayload['workplaceId'],
    personId: record.personId as SyncOpenItemPayload['personId'],
    originatingJournalId:
      record.originatingJournalId as SyncOpenItemPayload['originatingJournalId'],
    accountId: record.accountId as SyncOpenItemPayload['accountId'],
    direction: record.direction as SyncOpenItemPayload['direction'],
    originalAmount: record.originalAmount as SyncOpenItemPayload['originalAmount'],
    currencyCode: record.currencyCode as SyncOpenItemPayload['currencyCode'],
    createdAt: record.createdAt as SyncOpenItemPayload['createdAt'],
    updatedAt: record.updatedAt as SyncOpenItemPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncOpenItemPayload['deletedAt'],
  };
}

export function validateSyncSettlementAllocationPayload(
  value: unknown,
  label = 'settlementAllocation',
): SyncSettlementAllocationPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'personId',
    'openItemId',
    'settlementJournalId',
    'accountId',
    'allocationKind',
    'amount',
    'isActive',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqString(record.personId, `${label}.personId`);
  reqString(record.openItemId, `${label}.openItemId`);
  reqString(record.settlementJournalId, `${label}.settlementJournalId`);
  reqString(record.accountId, `${label}.accountId`);
  if (
    record.allocationKind !== 'repayment' &&
    record.allocationKind !== 'write_off' &&
    record.allocationKind !== 'auto_settle'
  ) {
    fail(`Invalid allocationKind on ${label}`);
  }
  reqPositiveNumber(record.amount, `${label}.amount`);
  reqBoolean(record.isActive, `${label}.isActive`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  optNullNonNegativeInt(record.deletedAt, `${label}.deletedAt`);
  return {
    id: record.id as SyncSettlementAllocationPayload['id'],
    workplaceId: record.workplaceId as SyncSettlementAllocationPayload['workplaceId'],
    personId: record.personId as SyncSettlementAllocationPayload['personId'],
    openItemId: record.openItemId as SyncSettlementAllocationPayload['openItemId'],
    settlementJournalId:
      record.settlementJournalId as SyncSettlementAllocationPayload['settlementJournalId'],
    accountId: record.accountId as SyncSettlementAllocationPayload['accountId'],
    allocationKind: record.allocationKind as SyncSettlementAllocationPayload['allocationKind'],
    amount: record.amount as SyncSettlementAllocationPayload['amount'],
    isActive: record.isActive as SyncSettlementAllocationPayload['isActive'],
    createdAt: record.createdAt as SyncSettlementAllocationPayload['createdAt'],
    updatedAt: record.updatedAt as SyncSettlementAllocationPayload['updatedAt'],
    deletedAt: record.deletedAt as SyncSettlementAllocationPayload['deletedAt'],
  };
}

export function validateSyncInboxRecordPayload(
  value: unknown,
  label = 'inboxRecord',
): SyncInboxRecordPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'channel',
    'deviceSourceId',
    'inputDate',
    'inputFingerprint',
    'parseStatus',
    'parsedAmount',
    'parsedCurrencyCode',
    'parsedMerchant',
    'parsedAccountSource',
    'referenceNumber',
    'direction',
    'processingStatus',
    'linkedJournalId',
    'duplicateJournalId',
    'duplicateConfidence',
    'parseConfidence',
    'parseReason',
    'metadataJson',
    'firstSeenAt',
    'lastScannedAt',
    'processedAt',
    'createdAt',
    'updatedAt',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  if (record.channel !== 'sms' && record.channel !== 'voice') {
    fail(`Excluded or invalid inbox channel "${String(record.channel)}" on ${label}`);
  }
  reqString(record.deviceSourceId, `${label}.deviceSourceId`);
  reqNonNegativeInt(record.inputDate, `${label}.inputDate`);
  reqString(record.inputFingerprint, `${label}.inputFingerprint`);
  reqEnum(record.parseStatus, INBOX_PARSE_STATUSES, `${label}.parseStatus`);
  optNullNumber(record.parsedAmount, `${label}.parsedAmount`);
  optNullString(record.parsedCurrencyCode, `${label}.parsedCurrencyCode`);
  optNullString(record.parsedMerchant, `${label}.parsedMerchant`);
  optNullString(record.parsedAccountSource, `${label}.parsedAccountSource`);
  optNullString(record.referenceNumber, `${label}.referenceNumber`);
  reqEnum(record.direction, TRANSACTION_DIRECTIONS, `${label}.direction`);
  reqEnum(record.processingStatus, INBOX_PROCESSING_STATUSES, `${label}.processingStatus`);
  optNullString(record.linkedJournalId, `${label}.linkedJournalId`);
  optNullString(record.duplicateJournalId, `${label}.duplicateJournalId`);
  optNullNumber(record.duplicateConfidence, `${label}.duplicateConfidence`);
  optNullNumber(record.parseConfidence, `${label}.parseConfidence`);
  optNullString(record.parseReason, `${label}.parseReason`);
  validateSanitizedJsonString(record.metadataJson, `${label}.metadataJson`, true);
  reqNonNegativeInt(record.firstSeenAt, `${label}.firstSeenAt`);
  reqNonNegativeInt(record.lastScannedAt, `${label}.lastScannedAt`);
  optNullNonNegativeInt(record.processedAt, `${label}.processedAt`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  reqNonNegativeInt(record.updatedAt, `${label}.updatedAt`);
  return {
    id: record.id as SyncInboxRecordPayload['id'],
    workplaceId: record.workplaceId as SyncInboxRecordPayload['workplaceId'],
    channel: record.channel as SyncInboxRecordPayload['channel'],
    deviceSourceId: record.deviceSourceId as SyncInboxRecordPayload['deviceSourceId'],
    inputDate: record.inputDate as SyncInboxRecordPayload['inputDate'],
    inputFingerprint: record.inputFingerprint as SyncInboxRecordPayload['inputFingerprint'],
    parseStatus: record.parseStatus as SyncInboxRecordPayload['parseStatus'],
    parsedAmount: record.parsedAmount as SyncInboxRecordPayload['parsedAmount'],
    parsedCurrencyCode: record.parsedCurrencyCode as SyncInboxRecordPayload['parsedCurrencyCode'],
    parsedMerchant: record.parsedMerchant as SyncInboxRecordPayload['parsedMerchant'],
    parsedAccountSource:
      record.parsedAccountSource as SyncInboxRecordPayload['parsedAccountSource'],
    referenceNumber: record.referenceNumber as SyncInboxRecordPayload['referenceNumber'],
    direction: record.direction as SyncInboxRecordPayload['direction'],
    processingStatus: record.processingStatus as SyncInboxRecordPayload['processingStatus'],
    linkedJournalId: record.linkedJournalId as SyncInboxRecordPayload['linkedJournalId'],
    duplicateJournalId: record.duplicateJournalId as SyncInboxRecordPayload['duplicateJournalId'],
    duplicateConfidence:
      record.duplicateConfidence as SyncInboxRecordPayload['duplicateConfidence'],
    parseConfidence: record.parseConfidence as SyncInboxRecordPayload['parseConfidence'],
    parseReason: record.parseReason as SyncInboxRecordPayload['parseReason'],
    metadataJson: record.metadataJson as SyncInboxRecordPayload['metadataJson'],
    firstSeenAt: record.firstSeenAt as SyncInboxRecordPayload['firstSeenAt'],
    lastScannedAt: record.lastScannedAt as SyncInboxRecordPayload['lastScannedAt'],
    processedAt: record.processedAt as SyncInboxRecordPayload['processedAt'],
    createdAt: record.createdAt as SyncInboxRecordPayload['createdAt'],
    updatedAt: record.updatedAt as SyncInboxRecordPayload['updatedAt'],
  };
}

export function validateSyncAuditEventPayload(
  value: unknown,
  label = 'auditEvent',
): SyncAuditEventPayload {
  const record = asRecord(value, label, [
    'id',
    'workplaceId',
    'entityType',
    'entityId',
    'action',
    'changes',
    'timestamp',
    'createdAt',
    'source',
    'eventType',
    'correlationId',
  ]);
  reqString(record.id, `${label}.id`);
  reqString(record.workplaceId, `${label}.workplaceId`);
  reqEnum(record.entityType, SYNCED_AUDIT_ENTITY_TYPES, `${label}.entityType`);
  reqString(record.entityId, `${label}.entityId`);
  reqEnum(record.action, AUDIT_ACTIONS, `${label}.action`);
  const changes = validateSanitizedJsonString(record.changes, `${label}.changes`, false) as string;
  if (isEmailAuditChanges(changes)) {
    fail(`Excluded email-channel audit event on ${label}`);
  }
  reqNonNegativeInt(record.timestamp, `${label}.timestamp`);
  reqNonNegativeInt(record.createdAt, `${label}.createdAt`);
  optNullString(record.source, `${label}.source`);
  optNullString(record.eventType, `${label}.eventType`);
  optNullString(record.correlationId, `${label}.correlationId`);
  return {
    id: record.id as SyncAuditEventPayload['id'],
    workplaceId: record.workplaceId as SyncAuditEventPayload['workplaceId'],
    entityType: record.entityType as SyncAuditEventPayload['entityType'],
    entityId: record.entityId as SyncAuditEventPayload['entityId'],
    action: record.action as SyncAuditEventPayload['action'],
    changes: record.changes as SyncAuditEventPayload['changes'],
    timestamp: record.timestamp as SyncAuditEventPayload['timestamp'],
    createdAt: record.createdAt as SyncAuditEventPayload['createdAt'],
    source: record.source as SyncAuditEventPayload['source'],
    eventType: record.eventType as SyncAuditEventPayload['eventType'],
    correlationId: record.correlationId as SyncAuditEventPayload['correlationId'],
  };
}

export function validateSyncWorkplaceSnapshot(
  value: unknown,
  label = 'snapshot',
): SyncWorkplaceSnapshotPayload {
  const record = asRecord(value, label, SYNC_SNAPSHOT_ENTITY_KEYS);
  validateSyncWorkplacePayload(record.workplace, `${label}.workplace`);
  validateSyncWorkplaceSettingsPayload(record.workplaceSettings, `${label}.workplaceSettings`);
  asArray(record.accounts, `${label}.accounts`, validateSyncAccountPayload);
  asArray(record.accountMetadata, `${label}.accountMetadata`, validateSyncAccountMetadataPayload);
  asArray(record.accountMatchers, `${label}.accountMatchers`, validateSyncAccountMatcherPayload);
  asArray(record.budgets, `${label}.budgets`, validateSyncBudgetPayload);
  asArray(record.budgetScopes, `${label}.budgetScopes`, validateSyncBudgetScopePayload);
  asArray(record.plannedPayments, `${label}.plannedPayments`, validateSyncPlannedPaymentPayload);
  asArray(record.journals, `${label}.journals`, validateSyncJournalPayload);
  asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
  asArray(record.journalMetadata, `${label}.journalMetadata`, validateSyncJournalMetadataPayload);
  asArray(record.people, `${label}.people`, validateSyncPersonPayload);
  asArray(record.personAccounts, `${label}.personAccounts`, validateSyncPersonAccountPayload);
  asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
  asArray(
    record.settlementAllocations,
    `${label}.settlementAllocations`,
    validateSyncSettlementAllocationPayload,
  );
  asArray(
    record.transactionInboxRecords,
    `${label}.transactionInboxRecords`,
    validateSyncInboxRecordPayload,
  );
  asArray(record.auditLogs, `${label}.auditLogs`, validateSyncAuditEventPayload);
  return {
    workplace: record.workplace as SyncWorkplaceSnapshotPayload['workplace'],
    workplaceSettings:
      record.workplaceSettings as SyncWorkplaceSnapshotPayload['workplaceSettings'],
    accounts: record.accounts as SyncWorkplaceSnapshotPayload['accounts'],
    accountMetadata: record.accountMetadata as SyncWorkplaceSnapshotPayload['accountMetadata'],
    accountMatchers: record.accountMatchers as SyncWorkplaceSnapshotPayload['accountMatchers'],
    budgets: record.budgets as SyncWorkplaceSnapshotPayload['budgets'],
    budgetScopes: record.budgetScopes as SyncWorkplaceSnapshotPayload['budgetScopes'],
    plannedPayments: record.plannedPayments as SyncWorkplaceSnapshotPayload['plannedPayments'],
    journals: record.journals as SyncWorkplaceSnapshotPayload['journals'],
    transactions: record.transactions as SyncWorkplaceSnapshotPayload['transactions'],
    journalMetadata: record.journalMetadata as SyncWorkplaceSnapshotPayload['journalMetadata'],
    people: record.people as SyncWorkplaceSnapshotPayload['people'],
    personAccounts: record.personAccounts as SyncWorkplaceSnapshotPayload['personAccounts'],
    openItems: record.openItems as SyncWorkplaceSnapshotPayload['openItems'],
    settlementAllocations:
      record.settlementAllocations as SyncWorkplaceSnapshotPayload['settlementAllocations'],
    transactionInboxRecords:
      record.transactionInboxRecords as SyncWorkplaceSnapshotPayload['transactionInboxRecords'],
    auditLogs: record.auditLogs as SyncWorkplaceSnapshotPayload['auditLogs'],
  };
}

function validateTombstoneOrFail(
  kind: 'budget.delete' | 'account_matcher.delete',
  value: unknown,
  label: string,
) {
  try {
    return parseSyncHardDeleteTombstone(kind, value);
  } catch (error) {
    fail(`${label}: ${error instanceof Error ? error.message : 'Invalid tombstone'}`);
  }
}

export function validateSyncActionPayload(
  kind: SyncActionKind,
  payload: unknown,
  label = `payload(${kind})`,
): unknown {
  const parsedKind = (() => {
    try {
      return parseSyncActionKind(kind);
    } catch {
      fail(`Unknown sync action kind: ${String(kind)}`);
    }
  })();

  switch (parsedKind) {
    case 'workplace.publish': {
      const record = asRecord(payload, label, ['snapshot']);
      validateSyncWorkplaceSnapshot(record.snapshot, `${label}.snapshot`);
      return record;
    }
    case 'workplace.update': {
      const record = asRecord(payload, label, ['workplace']);
      validateSyncWorkplacePayload(record.workplace, `${label}.workplace`);
      return {
        workplace: record.workplace as SyncWorkplaceUpdatePayload['workplace'],
      };
    }
    case 'workplace_settings.update': {
      const record = asRecord(payload, label, ['workplaceSettings']);
      validateSyncWorkplaceSettingsPayload(record.workplaceSettings, `${label}.workplaceSettings`);
      return {
        workplaceSettings:
          record.workplaceSettings as SyncWorkplaceSettingsUpdatePayload['workplaceSettings'],
      };
    }
    case 'account.upsert': {
      const record = asRecord(payload, label, [
        'account',
        'metadata',
        'openingBalancesAccount',
        'openingJournal',
        'openingTransactions',
      ]);
      validateSyncAccountPayload(record.account, `${label}.account`);
      if (record.metadata !== null) {
        validateSyncAccountMetadataPayload(record.metadata, `${label}.metadata`);
      }
      if (record.openingBalancesAccount !== undefined && record.openingBalancesAccount !== null) {
        validateSyncAccountPayload(
          record.openingBalancesAccount,
          `${label}.openingBalancesAccount`,
        );
      }
      if (record.openingJournal !== undefined && record.openingJournal !== null) {
        validateSyncJournalPayload(record.openingJournal, `${label}.openingJournal`);
      }
      if (record.openingTransactions !== undefined) {
        asArray(
          record.openingTransactions,
          `${label}.openingTransactions`,
          validateSyncTransactionPayload,
        );
      }
      return {
        account: record.account as SyncAccountUpsertPayload['account'],
        metadata: record.metadata as SyncAccountUpsertPayload['metadata'],
        ...('openingBalancesAccount' in record
          ? {
              openingBalancesAccount:
                record.openingBalancesAccount as SyncAccountUpsertPayload['openingBalancesAccount'],
            }
          : {}),
        ...('openingJournal' in record
          ? { openingJournal: record.openingJournal as SyncAccountUpsertPayload['openingJournal'] }
          : {}),
        ...('openingTransactions' in record
          ? {
              openingTransactions:
                record.openingTransactions as SyncAccountUpsertPayload['openingTransactions'],
            }
          : {}),
      };
    }
    case 'account.tree_update': {
      const record = asRecord(payload, label, ['accounts']);
      const accounts = asArray(record.accounts, `${label}.accounts`, validateSyncAccountPayload);
      if (accounts.length === 0) fail(`${label}.accounts must not be empty`);
      return {
        accounts: record.accounts as SyncAccountTreeUpdatePayload['accounts'],
      };
    }
    case 'account.delete':
    case 'account.recover': {
      const record = asRecord(payload, label, ['account']);
      validateSyncAccountPayload(record.account, `${label}.account`);
      return {
        account: record.account as (
          SyncAccountDeletePayload | SyncAccountRecoverPayload
        )['account'],
      };
    }
    case 'account.merge': {
      const record = asRecord(payload, label, [
        'targetAccountId',
        'sourceAccounts',
        'movedChildren',
        'retargetedAccountMetadata',
        'removedSourceMetadataIds',
        'retargetedTransactions',
        'retargetedJournalMetadata',
        'plannedPayments',
        'budgets',
        'budgetScopes',
        'removedBudgetScopeIds',
        'accountMatchers',
        'deletedAccountMatcherTombstones',
      ]);
      reqString(record.targetAccountId, `${label}.targetAccountId`);
      asArray(record.sourceAccounts, `${label}.sourceAccounts`, validateSyncAccountPayload);
      asArray(record.movedChildren, `${label}.movedChildren`, validateSyncAccountPayload);
      asArray(
        record.retargetedAccountMetadata,
        `${label}.retargetedAccountMetadata`,
        validateSyncAccountMetadataPayload,
      );
      asArray(record.removedSourceMetadataIds, `${label}.removedSourceMetadataIds`, reqString);
      asArray(
        record.retargetedTransactions,
        `${label}.retargetedTransactions`,
        validateSyncTransactionPayload,
      );
      asArray(
        record.retargetedJournalMetadata,
        `${label}.retargetedJournalMetadata`,
        validateSyncJournalMetadataPayload,
      );
      asArray(
        record.plannedPayments,
        `${label}.plannedPayments`,
        validateSyncPlannedPaymentPayload,
      );
      asArray(record.budgets, `${label}.budgets`, validateSyncBudgetPayload);
      asArray(record.budgetScopes, `${label}.budgetScopes`, validateSyncBudgetScopePayload);
      asArray(record.removedBudgetScopeIds, `${label}.removedBudgetScopeIds`, reqString);
      asArray(
        record.accountMatchers,
        `${label}.accountMatchers`,
        validateSyncAccountMatcherPayload,
      );
      asArray(
        record.deletedAccountMatcherTombstones,
        `${label}.deletedAccountMatcherTombstones`,
        (item, itemLabel) => validateTombstoneOrFail('account_matcher.delete', item, itemLabel),
      );
      return {
        targetAccountId: record.targetAccountId as SyncAccountMergePayload['targetAccountId'],
        sourceAccounts: record.sourceAccounts as SyncAccountMergePayload['sourceAccounts'],
        movedChildren: record.movedChildren as SyncAccountMergePayload['movedChildren'],
        retargetedAccountMetadata:
          record.retargetedAccountMetadata as SyncAccountMergePayload['retargetedAccountMetadata'],
        removedSourceMetadataIds:
          record.removedSourceMetadataIds as SyncAccountMergePayload['removedSourceMetadataIds'],
        retargetedTransactions:
          record.retargetedTransactions as SyncAccountMergePayload['retargetedTransactions'],
        retargetedJournalMetadata:
          record.retargetedJournalMetadata as SyncAccountMergePayload['retargetedJournalMetadata'],
        plannedPayments: record.plannedPayments as SyncAccountMergePayload['plannedPayments'],
        budgets: record.budgets as SyncAccountMergePayload['budgets'],
        budgetScopes: record.budgetScopes as SyncAccountMergePayload['budgetScopes'],
        removedBudgetScopeIds:
          record.removedBudgetScopeIds as SyncAccountMergePayload['removedBudgetScopeIds'],
        accountMatchers: record.accountMatchers as SyncAccountMergePayload['accountMatchers'],
        deletedAccountMatcherTombstones:
          record.deletedAccountMatcherTombstones as SyncAccountMergePayload['deletedAccountMatcherTombstones'],
      };
    }
    case 'account_matcher.upsert': {
      const record = asRecord(payload, label, ['accountMatcher']);
      validateSyncAccountMatcherPayload(record.accountMatcher, `${label}.accountMatcher`);
      return {
        accountMatcher: record.accountMatcher as SyncAccountMatcherUpsertPayload['accountMatcher'],
      };
    }
    case 'account_matcher.delete': {
      const record = asRecord(payload, label, ['tombstone']);
      validateTombstoneOrFail('account_matcher.delete', record.tombstone, `${label}.tombstone`);
      return {
        tombstone: record.tombstone as SyncAccountMatcherDeletePayload['tombstone'],
      };
    }
    case 'budget.upsert': {
      const record = asRecord(payload, label, ['budget', 'budgetScopes']);
      validateSyncBudgetPayload(record.budget, `${label}.budget`);
      asArray(record.budgetScopes, `${label}.budgetScopes`, validateSyncBudgetScopePayload);
      return {
        budget: record.budget as SyncBudgetUpsertPayload['budget'],
        budgetScopes: record.budgetScopes as SyncBudgetUpsertPayload['budgetScopes'],
      };
    }
    case 'budget.delete': {
      const record = asRecord(payload, label, ['tombstone', 'budget', 'budgetScopes']);
      validateTombstoneOrFail('budget.delete', record.tombstone, `${label}.tombstone`);
      if (record.budget !== undefined) {
        validateSyncBudgetPayload(record.budget, `${label}.budget`);
      }
      if (record.budgetScopes !== undefined) {
        asArray(record.budgetScopes, `${label}.budgetScopes`, validateSyncBudgetScopePayload);
      }
      return {
        tombstone: record.tombstone as SyncBudgetDeletePayload['tombstone'],
        budget: record.budget as SyncBudgetDeletePayload['budget'],
        budgetScopes: record.budgetScopes as SyncBudgetDeletePayload['budgetScopes'],
      };
    }
    case 'planned_payment.upsert':
    case 'planned_payment.delete': {
      const record = asRecord(payload, label, [
        'plannedPayment',
        'deletedJournals',
        'deletedTransactions',
      ]);
      validateSyncPlannedPaymentPayload(record.plannedPayment, `${label}.plannedPayment`);
      asArray(record.deletedJournals, `${label}.deletedJournals`, validateSyncJournalPayload);
      asArray(
        record.deletedTransactions,
        `${label}.deletedTransactions`,
        validateSyncTransactionPayload,
      );
      return {
        plannedPayment: record.plannedPayment as (
          SyncPlannedPaymentUpsertPayload | SyncPlannedPaymentDeletePayload
        )['plannedPayment'],
        deletedJournals: record.deletedJournals as (
          SyncPlannedPaymentUpsertPayload | SyncPlannedPaymentDeletePayload
        )['deletedJournals'],
        deletedTransactions: record.deletedTransactions as (
          SyncPlannedPaymentUpsertPayload | SyncPlannedPaymentDeletePayload
        )['deletedTransactions'],
      };
    }
    case 'planned_payment.occurrence_settle': {
      const record = asRecord(payload, label, [
        'plannedPaymentId',
        'occurrenceDay',
        'journal',
        'retiredPlannedJournal',
        'additionalSkippedJournals',
        'transactions',
        'journalMetadata',
        'openItems',
        'settlementAllocations',
        'inboxRecords',
        'plannedPayment',
      ]);
      reqString(record.plannedPaymentId, `${label}.plannedPaymentId`);
      reqNonNegativeInt(record.occurrenceDay, `${label}.occurrenceDay`);
      if (record.journal !== null) {
        validateSyncJournalPayload(record.journal, `${label}.journal`);
      }
      if (record.retiredPlannedJournal !== null) {
        validateSyncJournalPayload(record.retiredPlannedJournal, `${label}.retiredPlannedJournal`);
      }
      if (record.additionalSkippedJournals !== undefined) {
        asArray(
          record.additionalSkippedJournals,
          `${label}.additionalSkippedJournals`,
          validateSyncJournalPayload,
        );
      }
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      if (record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      asArray(record.inboxRecords, `${label}.inboxRecords`, validateSyncInboxRecordPayload);
      if (record.plannedPayment !== null) {
        validateSyncPlannedPaymentCursorPayload(record.plannedPayment, `${label}.plannedPayment`);
      }
      return {
        plannedPaymentId:
          record.plannedPaymentId as SyncPlannedPaymentOccurrenceSettlePayload['plannedPaymentId'],
        occurrenceDay:
          record.occurrenceDay as SyncPlannedPaymentOccurrenceSettlePayload['occurrenceDay'],
        journal: record.journal as SyncPlannedPaymentOccurrenceSettlePayload['journal'],
        retiredPlannedJournal:
          record.retiredPlannedJournal as SyncPlannedPaymentOccurrenceSettlePayload['retiredPlannedJournal'],
        ...('additionalSkippedJournals' in record
          ? {
              additionalSkippedJournals:
                record.additionalSkippedJournals as SyncPlannedPaymentOccurrenceSettlePayload['additionalSkippedJournals'],
            }
          : {}),
        transactions:
          record.transactions as SyncPlannedPaymentOccurrenceSettlePayload['transactions'],
        journalMetadata:
          record.journalMetadata as SyncPlannedPaymentOccurrenceSettlePayload['journalMetadata'],
        openItems: record.openItems as SyncPlannedPaymentOccurrenceSettlePayload['openItems'],
        settlementAllocations:
          record.settlementAllocations as SyncPlannedPaymentOccurrenceSettlePayload['settlementAllocations'],
        inboxRecords:
          record.inboxRecords as SyncPlannedPaymentOccurrenceSettlePayload['inboxRecords'],
        plannedPayment:
          record.plannedPayment as SyncPlannedPaymentOccurrenceSettlePayload['plannedPayment'],
      };
    }
    case 'journal.upsert': {
      const record = asRecord(payload, label, [
        'journal',
        'transactions',
        'journalMetadata',
        'openItems',
        'settlementAllocations',
        'inboxRecords',
      ]);
      validateSyncJournalPayload(record.journal, `${label}.journal`);
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      if (record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      asArray(record.inboxRecords, `${label}.inboxRecords`, validateSyncInboxRecordPayload);
      return {
        journal: record.journal as SyncJournalUpsertPayload['journal'],
        transactions: record.transactions as SyncJournalUpsertPayload['transactions'],
        journalMetadata: record.journalMetadata as SyncJournalUpsertPayload['journalMetadata'],
        openItems: record.openItems as SyncJournalUpsertPayload['openItems'],
        settlementAllocations:
          record.settlementAllocations as SyncJournalUpsertPayload['settlementAllocations'],
        inboxRecords: record.inboxRecords as SyncJournalUpsertPayload['inboxRecords'],
      };
    }
    case 'journal.reverse': {
      const record = asRecord(payload, label, [
        'originalJournal',
        'reversingJournal',
        'transactions',
        'journalMetadata',
        'openItems',
        'settlementAllocations',
      ]);
      validateSyncJournalPayload(record.originalJournal, `${label}.originalJournal`);
      validateSyncJournalPayload(record.reversingJournal, `${label}.reversingJournal`);
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      if (record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      return {
        originalJournal: record.originalJournal as SyncJournalReversePayload['originalJournal'],
        reversingJournal: record.reversingJournal as SyncJournalReversePayload['reversingJournal'],
        transactions: record.transactions as SyncJournalReversePayload['transactions'],
        journalMetadata: record.journalMetadata as SyncJournalReversePayload['journalMetadata'],
        openItems: record.openItems as SyncJournalReversePayload['openItems'],
        settlementAllocations:
          record.settlementAllocations as SyncJournalReversePayload['settlementAllocations'],
      };
    }
    case 'journal.merge': {
      const record = asRecord(payload, label, [
        'journal',
        'transactions',
        'journalMetadata',
        'sourceJournals',
        'retargetedMetadata',
        'inboxRecords',
        'openItems',
        'settlementAllocations',
      ]);
      validateSyncJournalPayload(record.journal, `${label}.journal`);
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      if (record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      asArray(record.sourceJournals, `${label}.sourceJournals`, validateSyncJournalPayload);
      asArray(
        record.retargetedMetadata,
        `${label}.retargetedMetadata`,
        validateSyncJournalMetadataPayload,
      );
      asArray(record.inboxRecords, `${label}.inboxRecords`, validateSyncInboxRecordPayload);
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      return {
        journal: record.journal as SyncJournalMergePayload['journal'],
        transactions: record.transactions as SyncJournalMergePayload['transactions'],
        journalMetadata: record.journalMetadata as SyncJournalMergePayload['journalMetadata'],
        sourceJournals: record.sourceJournals as SyncJournalMergePayload['sourceJournals'],
        retargetedMetadata:
          record.retargetedMetadata as SyncJournalMergePayload['retargetedMetadata'],
        inboxRecords: record.inboxRecords as SyncJournalMergePayload['inboxRecords'],
        openItems: record.openItems as SyncJournalMergePayload['openItems'],
        settlementAllocations:
          record.settlementAllocations as SyncJournalMergePayload['settlementAllocations'],
      };
    }
    case 'journal.plan_attach': {
      const record = asRecord(payload, label, [
        'captureJournal',
        'transactions',
        'journalMetadata',
        'retiredPlannedJournal',
        'openItems',
        'settlementAllocations',
      ]);
      validateSyncJournalPayload(record.captureJournal, `${label}.captureJournal`);
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      if (record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      validateSyncJournalPayload(record.retiredPlannedJournal, `${label}.retiredPlannedJournal`);
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      return {
        captureJournal: record.captureJournal as SyncJournalPlanAttachPayload['captureJournal'],
        transactions: record.transactions as SyncJournalPlanAttachPayload['transactions'],
        journalMetadata: record.journalMetadata as SyncJournalPlanAttachPayload['journalMetadata'],
        retiredPlannedJournal:
          record.retiredPlannedJournal as SyncJournalPlanAttachPayload['retiredPlannedJournal'],
        openItems: record.openItems as SyncJournalPlanAttachPayload['openItems'],
        settlementAllocations:
          record.settlementAllocations as SyncJournalPlanAttachPayload['settlementAllocations'],
      };
    }
    case 'journal.undo_plan_attach': {
      const record = asRecord(payload, label, [
        'captureJournal',
        'transactions',
        'journalMetadata',
        'restoredPlannedJournal',
        'openItems',
        'settlementAllocations',
      ]);
      validateSyncJournalPayload(record.captureJournal, `${label}.captureJournal`);
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      if (record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      validateSyncJournalPayload(record.restoredPlannedJournal, `${label}.restoredPlannedJournal`);
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      return {
        captureJournal: record.captureJournal as SyncJournalUndoPlanAttachPayload['captureJournal'],
        transactions: record.transactions as SyncJournalUndoPlanAttachPayload['transactions'],
        journalMetadata:
          record.journalMetadata as SyncJournalUndoPlanAttachPayload['journalMetadata'],
        restoredPlannedJournal:
          record.restoredPlannedJournal as SyncJournalUndoPlanAttachPayload['restoredPlannedJournal'],
        openItems: record.openItems as SyncJournalUndoPlanAttachPayload['openItems'],
        settlementAllocations:
          record.settlementAllocations as SyncJournalUndoPlanAttachPayload['settlementAllocations'],
      };
    }
    case 'journal.delete':
    case 'journal.recover': {
      const record = asRecord(payload, label, [
        'journals',
        'transactions',
        'openItems',
        'settlementAllocations',
      ]);
      const journals = asArray(record.journals, `${label}.journals`, validateSyncJournalPayload);
      if (journals.length === 0) fail(`${label}.journals must not be empty`);
      asArray(record.transactions, `${label}.transactions`, validateSyncTransactionPayload);
      asArray(record.openItems, `${label}.openItems`, validateSyncOpenItemPayload);
      asArray(
        record.settlementAllocations,
        `${label}.settlementAllocations`,
        validateSyncSettlementAllocationPayload,
      );
      return {
        journals: record.journals as (
          SyncJournalDeletePayload | SyncJournalRecoverPayload
        )['journals'],
        transactions: record.transactions as (
          SyncJournalDeletePayload | SyncJournalRecoverPayload
        )['transactions'],
        openItems: record.openItems as (
          SyncJournalDeletePayload | SyncJournalRecoverPayload
        )['openItems'],
        settlementAllocations: record.settlementAllocations as (
          SyncJournalDeletePayload | SyncJournalRecoverPayload
        )['settlementAllocations'],
      };
    }
    case 'journal.status_update': {
      const record = asRecord(payload, label, ['journals']);
      const journals = asArray(record.journals, `${label}.journals`, validateSyncJournalPayload);
      if (journals.length === 0) fail(`${label}.journals must not be empty`);
      return {
        journals: record.journals as SyncJournalStatusUpdatePayload['journals'],
      };
    }
    case 'person.upsert': {
      const record = asRecord(payload, label, ['person']);
      validateSyncPersonPayload(record.person, `${label}.person`);
      return {
        person: record.person as SyncPersonUpsertPayload['person'],
      };
    }
    case 'person.create_linked': {
      const record = asRecord(payload, label, ['person', 'personAccount', 'account']);
      validateSyncPersonPayload(record.person, `${label}.person`);
      validateSyncPersonAccountPayload(record.personAccount, `${label}.personAccount`);
      if (record.account !== undefined) {
        validateSyncAccountPayload(record.account, `${label}.account`);
      }
      return {
        person: record.person as SyncPersonCreateLinkedPayload['person'],
        personAccount: record.personAccount as SyncPersonCreateLinkedPayload['personAccount'],
        ...('account' in record
          ? { account: record.account as SyncPersonCreateLinkedPayload['account'] }
          : {}),
      };
    }
    case 'person_account.link':
    case 'person_account.unlink': {
      const record = asRecord(payload, label, ['personAccount']);
      validateSyncPersonAccountPayload(record.personAccount, `${label}.personAccount`);
      return {
        personAccount: record.personAccount as (
          SyncPersonAccountLinkPayload | SyncPersonAccountUnlinkPayload
        )['personAccount'],
      };
    }
    case 'inbox_record.upsert': {
      const record = asRecord(payload, label, ['inboxRecord', 'journalMetadata']);
      validateSyncInboxRecordPayload(record.inboxRecord, `${label}.inboxRecord`);
      if (record.journalMetadata !== undefined && record.journalMetadata !== null) {
        validateSyncJournalMetadataPayload(record.journalMetadata, `${label}.journalMetadata`);
      }
      return {
        inboxRecord: record.inboxRecord as SyncInboxRecordUpsertPayload['inboxRecord'],
        ...('journalMetadata' in record
          ? {
              journalMetadata:
                record.journalMetadata as SyncInboxRecordUpsertPayload['journalMetadata'],
            }
          : {}),
      };
    }
    case 'audit.append': {
      const record = asRecord(payload, label, ['auditEvents']);
      if (record.auditEvents !== undefined) {
        asArray(record.auditEvents, `${label}.auditEvents`, validateSyncAuditEventPayload);
      }
      return {
        ...('auditEvents' in record
          ? { auditEvents: record.auditEvents as SyncAuditAppendPayload['auditEvents'] }
          : {}),
      };
    }
  }
}

export function validateSyncActionEnvelope(value: unknown, label = 'action'): SyncActionEnvelope {
  const record = asRecord(value, label, [
    'actionId',
    'kind',
    'clientEditedAt',
    'baseRevisions',
    'dependencies',
    'payload',
    'auditEvents',
  ]);
  const actionId = (() => {
    try {
      return parseSyncActionId(record.actionId);
    } catch {
      fail(`Invalid actionId on ${label}`);
    }
  })();
  const kind = (() => {
    try {
      return parseSyncActionKind(record.kind);
    } catch {
      fail(`Unknown action kind on ${label}: ${String(record.kind)}`);
    }
  })();
  const clientEditedAt = reqNonNegativeInt(record.clientEditedAt, `${label}.clientEditedAt`);
  const baseRevisions = (() => {
    try {
      return parseSyncBaseRevisions(record.baseRevisions);
    } catch (error) {
      fail(
        `${label}.baseRevisions: ${error instanceof Error ? error.message : 'Invalid revisions'}`,
      );
    }
  })();
  const dependencies = asArray(record.dependencies, `${label}.dependencies`, (item, itemLabel) => {
    try {
      return parseSyncAggregateKey(item);
    } catch {
      fail(`Invalid dependency aggregate key on ${itemLabel}`);
    }
  });
  const payload = validateSyncActionPayload(kind, record.payload, `${label}.payload`);
  const auditEvents = asArray(
    record.auditEvents,
    `${label}.auditEvents`,
    validateSyncAuditEventPayload,
  );
  return {
    actionId,
    kind,
    clientEditedAt,
    baseRevisions,
    dependencies,
    payload,
    auditEvents,
  };
}

/**
 * Reusable PR 4 boundary validator for `POST /sync/v1/workplaces/publish` requests
 * (and `validateSyncWorkplaceSnapshot` for downloaded snapshots).
 */
export function validateSyncPublishRequest(
  value: unknown,
  label = 'publishRequest',
): SyncPublishRequestPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`Expected object for ${label}`);
  }
  validateSyncContractVersion((value as Record<string, unknown>).contractVersion);
  const record = asRecord(value, label, [
    'contractVersion',
    'clientSchemaVersion',
    'clientAppVersion',
    'idempotencyKey',
    'originDeviceId',
    'clientPublishedAt',
    'snapshot',
  ]);
  reqPositiveInt(record.clientSchemaVersion, `${label}.clientSchemaVersion`);
  reqString(record.clientAppVersion, `${label}.clientAppVersion`);
  reqString(record.idempotencyKey, `${label}.idempotencyKey`);
  reqString(record.originDeviceId, `${label}.originDeviceId`);
  reqNonNegativeInt(record.clientPublishedAt, `${label}.clientPublishedAt`);
  validateSyncWorkplaceSnapshot(record.snapshot, `${label}.snapshot`);
  return {
    contractVersion: record.contractVersion as SyncPublishRequestPayload['contractVersion'],
    clientSchemaVersion:
      record.clientSchemaVersion as SyncPublishRequestPayload['clientSchemaVersion'],
    clientAppVersion: record.clientAppVersion as SyncPublishRequestPayload['clientAppVersion'],
    idempotencyKey: record.idempotencyKey as SyncPublishRequestPayload['idempotencyKey'],
    originDeviceId: record.originDeviceId as SyncPublishRequestPayload['originDeviceId'],
    clientPublishedAt: record.clientPublishedAt as SyncPublishRequestPayload['clientPublishedAt'],
    snapshot: record.snapshot as SyncPublishRequestPayload['snapshot'],
  };
}

/**
 * Reusable PR 5 boundary validator for `POST /sync/v1/workplaces/:workplaceId/actions` requests.
 */
export function validateSyncPushRequest(
  value: unknown,
  label = 'pushRequest',
): SyncPushRequestPayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`Expected object for ${label}`);
  }
  validateSyncContractVersion((value as Record<string, unknown>).contractVersion);
  const record = asRecord(value, label, [
    'contractVersion',
    'clientSchemaVersion',
    'originDeviceId',
    'actions',
  ]);
  reqPositiveInt(record.clientSchemaVersion, `${label}.clientSchemaVersion`);
  reqString(record.originDeviceId, `${label}.originDeviceId`);
  const actions = asArray(record.actions, `${label}.actions`, validateSyncActionEnvelope);
  if (actions.length === 0) fail(`${label}.actions must not be empty`);
  return {
    contractVersion: SYNC_CONTRACT_VERSION,
    clientSchemaVersion: record.clientSchemaVersion as number,
    originDeviceId: record.originDeviceId as string,
    actions,
  };
}
