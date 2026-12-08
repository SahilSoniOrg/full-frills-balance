import { parseFundingAccountIds } from '@/src/domain/budget/fundingAccountIds';
import {
  parseCategoryDefaults,
  type CaptureCategoryDefault,
} from '@/src/domain/transaction-intelligence/categoryDefaults';
import { hashLegacySmsFingerprint } from '@/src/domain/transaction-intelligence/smsFingerprintHash';
import {
  isPrivateMetadataKey,
  mapRecordTree,
  SCRUB_RECURSE,
  SCRUB_SKIP,
} from '@/src/domain/transaction-intelligence/smsPrivateMetadata';
import type {
  AccountMatcherSuppression,
  AutomaticTransactionCapturePreferences,
} from '@/src/types/syncedWorkplacePreferences';
import {
  AccountSubtype,
  AccountType,
  InboxParseStatus,
  InboxProcessingStatus,
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
  TransactionDirection,
  TransactionType,
} from '@/src/types/enums';
import {
  asAccountId,
  asBudgetId,
  asJournalId,
  asOpenItemId,
  asPersonAccountId,
  asPersonId,
  asPlannedPaymentId,
  asSettlementAllocationId,
  asTransactionId,
  asWorkplaceId,
  type AccountId,
  type BudgetId,
  type JournalId,
  type OpenItemId,
  type PersonAccountId,
  type PersonId,
  type PlannedPaymentId,
  type SettlementAllocationId,
  type TransactionId,
  type WorkplaceId,
} from '@/src/types/ids';
import type { PlannedPaymentFxMode } from '@/src/types/plainDtos';
import {
  array,
  boolean,
  integer,
  isRecord,
  nonEmptyString,
  nullable,
  number,
  object,
  oneOf,
  string,
  timestamp,
  SyncContractValidationError,
} from './wire';
import type { SyncAuditEventDetails, SyncRecordEntityType } from './keys';

export interface SyncAccountMetadataEmbedded {
  id: string;
  statementDay: number | null;
  dueDay: number | null;
  minimumPaymentAmount: number | null;
  minimumBalanceAmount: number | null;
  creditLimitAmount: number | null;
  aprBps: number | null;
  emiDay: number | null;
  loanTenureMonths: number | null;
  autopayEnabled: boolean | null;
  gracePeriodDays: number | null;
  payFromAccountId: AccountId | null;
  minPaymentOnly: boolean | null;
  minimumPaymentPercent: number | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SyncBudgetScopeEmbedded {
  id: string;
  accountId: AccountId;
  createdAt: number;
  updatedAt: number;
}

export interface SyncTransactionEmbedded {
  id: TransactionId;
  accountId: AccountId;
  amount: number;
  transactionType: TransactionType;
  currencyCode: string;
  transactionDate: number;
  notes: string | null;
  exchangeRate: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncJournalMetadataEmbedded {
  id: string;
  importSource: string | null;
  originalSmsId: string | null;
  metadataJson: string | null;
  referenceNumber: string | null;
  captureReviewState: string | null;
  hasHistoricalSmsEvidence: boolean | null;
  createdAt: number;
  updatedAt: number;
}

export interface SyncWorkplacePayload {
  id: WorkplaceId;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncWorkplaceSettingsPayload {
  workplaceId: WorkplaceId;
  autoSettlePeopleBalances: boolean;
  automaticTransactionCapture: AutomaticTransactionCapturePreferences | null;
  openCaptureMerchants: string[];
  captureDescriptionDefaults: Record<string, string>;
  captureCategoryDefaults: CaptureCategoryDefault[];
  dismissedPatternIds: string[];
  accountMatcherSuppressions: AccountMatcherSuppression[];
  safeToSpendDays: number;
}

export interface SyncAccountPayload {
  id: AccountId;
  workplaceId: WorkplaceId;
  name: string;
  accountType: AccountType;
  accountSubtype: AccountSubtype | null;
  currencyCode: string;
  parentAccountId: AccountId | null;
  description: string | null;
  icon: string | null;
  color: string | null;
  orderNum: number | null;
  reconciledAt: number | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  metadata: SyncAccountMetadataEmbedded | null;
}

export interface SyncAccountMatcherPayload {
  id: string;
  workplaceId: WorkplaceId;
  accountId: AccountId;
  definitionJson: string;
  conditionsKey: string;
  isEnabled: boolean;
  provenance: string;
  createdAt: number;
  updatedAt: number;
}

export interface SyncBudgetPayload {
  id: BudgetId;
  workplaceId: WorkplaceId;
  name: string;
  amount: number;
  currencyCode: string;
  startMonth: string;
  intervalType: string;
  intervalN: number;
  startDate: number | null;
  recurrenceDay: number | null;
  recurrenceMonth: number | null;
  active: boolean;
  assetAccountIds: AccountId[];
  scopes: SyncBudgetScopeEmbedded[];
  createdAt: number;
  updatedAt: number;
}

export interface SyncPlannedPaymentPayload {
  id: PlannedPaymentId;
  workplaceId: WorkplaceId;
  name: string;
  description: string | null;
  amount: number;
  currencyCode: string;
  fxMode: PlannedPaymentFxMode | null;
  destinationAmount: number | null;
  fromAccountId: AccountId;
  toAccountId: AccountId | null;
  intervalN: number;
  intervalType: PlannedPaymentInterval;
  startDate: number;
  endDate: number | null;
  nextOccurrence: number;
  status: PlannedPaymentStatus;
  isAutoPost: boolean;
  recurrenceDay: number | null;
  recurrenceMonth: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncJournalPayload {
  id: JournalId;
  workplaceId: WorkplaceId;
  journalDate: number;
  description: string | null;
  notes: string | null;
  currencyCode: string;
  status: JournalStatus;
  originalJournalId: JournalId | null;
  reversingJournalId: JournalId | null;
  plannedPaymentId: PlannedPaymentId | null;
  totalAmount: number;
  transactionCount: number;
  displayType: JournalDisplayType;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  transactions: SyncTransactionEmbedded[];
  metadata: SyncJournalMetadataEmbedded | null;
}

export interface SyncPersonPayload {
  id: PersonId;
  workplaceId: WorkplaceId;
  name: string;
  notes: string | null;
  icon: string | null;
  color: string | null;
  defaultCurrencyCode: string | null;
  paymentHandle: string | null;
  phone: string | null;
  email: string | null;
  isPinned: boolean | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncPersonAccountPayload {
  id: PersonAccountId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  accountId: AccountId;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncOpenItemPayload {
  id: OpenItemId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  originatingJournalId: JournalId;
  accountId: AccountId;
  direction: 'receivable' | 'payable';
  originalAmount: number;
  currencyCode: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncSettlementAllocationPayload {
  id: SettlementAllocationId;
  workplaceId: WorkplaceId;
  personId: PersonId;
  openItemId: OpenItemId;
  settlementJournalId: JournalId;
  accountId: AccountId;
  allocationKind: 'repayment' | 'write_off' | 'auto_settle';
  amount: number;
  isActive: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncInboxRecordPayload {
  id: string;
  workplaceId: WorkplaceId;
  channel: 'sms' | 'voice';
  deviceSourceId: string;
  inputDate: number;
  inputFingerprint: string;
  parseStatus: InboxParseStatus;
  parsedAmount: number | null;
  parsedCurrencyCode: string | null;
  parsedMerchant: string | null;
  parsedAccountSource: string | null;
  referenceNumber: string | null;
  direction: TransactionDirection;
  processingStatus: InboxProcessingStatus;
  linkedJournalId: JournalId | null;
  duplicateJournalId: JournalId | null;
  duplicateConfidence: number | null;
  parseConfidence: number | null;
  parseReason: string | null;
  metadataJson: string | null;
  firstSeenAt: number;
  lastScannedAt: number;
  processedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SyncRecordPayloadMap {
  workplace: SyncWorkplacePayload;
  workplace_settings: SyncWorkplaceSettingsPayload;
  account: SyncAccountPayload;
  account_matcher: SyncAccountMatcherPayload;
  budget: SyncBudgetPayload;
  planned_payment: SyncPlannedPaymentPayload;
  journal: SyncJournalPayload;
  person: SyncPersonPayload;
  person_account: SyncPersonAccountPayload;
  open_item: SyncOpenItemPayload;
  settlement_allocation: SyncSettlementAllocationPayload;
  inbox_record: SyncInboxRecordPayload;
}

export interface SyncValueCodec<T> {
  encode(value: unknown, label: string): T;
  decode(value: unknown, label: string): T;
}

export type SyncFieldTable<T extends object> = {
  [K in keyof T]-?: SyncValueCodec<unknown>;
};

function codec<T>(
  parse: (value: unknown, label: string) => T,
  encode: (value: unknown, label: string) => T = parse,
): SyncValueCodec<T> {
  return { encode, decode: parse };
}

function fieldTable<T extends object>(fields: SyncFieldTable<T>): SyncValueCodec<T> {
  function map(value: unknown, label: string, direction: 'encode' | 'decode'): T {
    const source = object(value, label);
    const result: Record<string, unknown> = {};
    const entries = Object.entries(fields) as [string, SyncValueCodec<unknown>][];
    for (const [key, field] of entries) {
      if (direction === 'decode' && !(key in source)) {
        throw new SyncContractValidationError(`Missing ${label}.${key}`);
      }
      result[key] = field[direction](source[key], `${label}.${key}`);
    }
    return result as T;
  }

  return {
    encode: (value, label) => map(value, label, 'encode'),
    decode: (value, label) => map(value, label, 'decode'),
  };
}

function stringField(label = 'string'): SyncValueCodec<string> {
  return codec((value, fieldLabel) => string(value, fieldLabel || label));
}

function nonEmptyField(label = 'id'): SyncValueCodec<string> {
  return codec((value, fieldLabel) => nonEmptyString(value, fieldLabel || label));
}

function idField<T extends string>(brand: (value: string) => T): SyncValueCodec<T> {
  return codec((value, label) => brand(nonEmptyString(value, label)));
}

function numberField(): SyncValueCodec<number> {
  return codec((value, label) => number(value, label));
}

function integerField(): SyncValueCodec<number> {
  return codec((value, label) => integer(value, label));
}

function timestampField(): SyncValueCodec<number> {
  return codec(
    (value, label) => timestamp(value, label),
    (value, label) => {
      const epochMs = value instanceof Date ? value.getTime() : value;
      return timestamp(epochMs, label);
    },
  );
}

function nullableField<T>(inner: SyncValueCodec<T>): SyncValueCodec<T | null> {
  return codec(
    (value, label) => nullable(value, label, inner.decode),
    (value, label) => (value == null ? null : inner.encode(value, label)),
  );
}

function enumField<T extends string>(values: readonly T[]): SyncValueCodec<T> {
  return codec((value, label) => oneOf(value, label, values));
}

function arrayField<T>(inner: SyncValueCodec<T>): SyncValueCodec<T[]> {
  return codec(
    (value, label) => array(value, label, inner.decode),
    (value, label) => array(value, label, inner.encode),
  );
}

function mapStringValuesField(): SyncValueCodec<Record<string, string>> {
  return codec((value, label) => {
    const row = object(value, label);
    const result: Record<string, string> = {};
    for (const [key, entry] of Object.entries(row)) result[key] = string(entry, `${label}.${key}`);
    return result;
  });
}

function accountIdsField(): SyncValueCodec<AccountId[]> {
  return codec((value, label) => {
    if (typeof value === 'string') {
      try {
        return parseFundingAccountIds(value).map(id => asAccountId(id));
      } catch {
        throw new SyncContractValidationError(`Invalid account id list for ${label}`);
      }
    }
    return array(value, label, (entry, entryLabel) =>
      asAccountId(nonEmptyString(entry, entryLabel)),
    );
  });
}

function metadataJsonField(): SyncValueCodec<string | null> {
  function scrub(value: unknown, label: string): string | null {
    if (value == null || value === '') return null;
    const raw = string(value, label);
    try {
      return JSON.stringify(scrubSyncValue(JSON.parse(raw)));
    } catch {
      return null;
    }
  }
  return codec((value, label) => scrub(value, label));
}

function capturePreferences(value: unknown, label: string): AutomaticTransactionCapturePreferences {
  const row = object(value, label);
  const enabledAt =
    row.enabledAt === undefined ? undefined : number(row.enabledAt, `${label}.enabledAt`);
  const rawAccountIds = object(row.uncategorizedAccountIds, `${label}.uncategorizedAccountIds`);
  const uncategorizedAccountIds: Record<string, AccountId> = {};
  for (const [key, accountId] of Object.entries(rawAccountIds)) {
    uncategorizedAccountIds[key] = asAccountId(nonEmptyString(accountId, `${label}.${key}`));
  }
  return {
    enabled: boolean(row.enabled, `${label}.enabled`),
    ...(enabledAt === undefined ? {} : { enabledAt }),
    uncategorizedAccountIds,
  };
}

function capturePreferencesField(): SyncValueCodec<AutomaticTransactionCapturePreferences> {
  return codec(capturePreferences);
}

function captureCategoryDefaultsField(): SyncValueCodec<CaptureCategoryDefault[]> {
  return codec(value => parseCategoryDefaults(value));
}

function suppressionField(): SyncValueCodec<AccountMatcherSuppression> {
  return codec((value, label) => {
    const row = object(value, label);
    return {
      accountId: asAccountId(nonEmptyString(row.accountId, `${label}.accountId`)),
      conditionsKey: string(row.conditionsKey, `${label}.conditionsKey`),
      reason: oneOf(row.reason, `${label}.reason`, ['dismissed', 'forgotten']),
    };
  });
}

function scrubSyncValue(value: unknown): unknown {
  return mapRecordTree(value, (key, entry, normalizedKey) => {
    if (isPrivateMetadataKey(key)) return SCRUB_SKIP;
    if (normalizedKey === 'importsource' && entry === 'email') return null;
    if (normalizedKey === 'smsfingerprint' && typeof entry === 'string') {
      return hashLegacySmsFingerprint(entry);
    }
    if (
      (normalizedKey === 'metadatajson' || normalizedKey === 'capturemetadatajson') &&
      typeof entry === 'string'
    ) {
      return scrubMetadataJson(entry);
    }
    if (normalizedKey === 'transactioncapture' && isRecord(entry)) {
      const cleaned = scrubSyncValue(entry);
      if (isRecord(cleaned) && 'sources' in cleaned)
        cleaned.sources = scrubCaptureSources(cleaned.sources);
      return cleaned;
    }
    return SCRUB_RECURSE;
  });
}

function scrubCaptureSources(sources: unknown): unknown {
  if (!Array.isArray(sources)) return scrubSyncValue(sources);
  const filtered: unknown[] = [];
  for (const item of sources) {
    if (isRecord(item) && item.channel === 'email') continue;
    const scrubbed = scrubSyncValue(item);
    if (isRecord(scrubbed) && typeof scrubbed.fingerprint === 'string') {
      scrubbed.fingerprint = hashLegacySmsFingerprint(scrubbed.fingerprint);
    }
    filtered.push(scrubbed);
  }
  return filtered;
}

function scrubMetadataJson(raw: string): string | null {
  try {
    return JSON.stringify(scrubSyncValue(JSON.parse(raw)));
  } catch {
    return null;
  }
}

function sanitizeSyncAuditChanges(raw: string): string {
  try {
    return JSON.stringify(scrubSyncValue(JSON.parse(raw)));
  } catch {
    return '{}';
  }
}

const accountIdField = idField(asAccountId);
const budgetIdField = idField(asBudgetId);
const journalIdField = idField(asJournalId);
const personIdField = idField(asPersonId);
const plannedPaymentIdField = idField(asPlannedPaymentId);
const workplaceIdField = idField(asWorkplaceId);
const openItemIdField = idField(asOpenItemId);

const accountMetadataFields = {
  id: nonEmptyField(),
  statementDay: nullableField(numberField()),
  dueDay: nullableField(numberField()),
  minimumPaymentAmount: nullableField(numberField()),
  minimumBalanceAmount: nullableField(numberField()),
  creditLimitAmount: nullableField(numberField()),
  aprBps: nullableField(numberField()),
  emiDay: nullableField(numberField()),
  loanTenureMonths: nullableField(numberField()),
  autopayEnabled: nullableField(codec(boolean)),
  gracePeriodDays: nullableField(numberField()),
  payFromAccountId: nullableField(accountIdField),
  minPaymentOnly: nullableField(codec(boolean)),
  minimumPaymentPercent: nullableField(numberField()),
  notes: nullableField(stringField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncAccountMetadataEmbedded>;

const budgetScopeFields = {
  id: nonEmptyField(),
  accountId: accountIdField,
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncBudgetScopeEmbedded>;

const transactionFields = {
  id: idField(asTransactionId),
  accountId: accountIdField,
  amount: numberField(),
  transactionType: enumField(Object.values(TransactionType)),
  currencyCode: stringField(),
  transactionDate: timestampField(),
  notes: nullableField(stringField()),
  exchangeRate: nullableField(numberField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies SyncFieldTable<SyncTransactionEmbedded>;

const journalMetadataFields = {
  id: nonEmptyField(),
  importSource: nullableField(
    codec((value, label) => (string(value, label) === 'email' ? null : string(value, label))),
  ),
  originalSmsId: nullableField(stringField()),
  metadataJson: metadataJsonField(),
  referenceNumber: nullableField(stringField()),
  captureReviewState: nullableField(stringField()),
  hasHistoricalSmsEvidence: nullableField(codec(boolean)),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncJournalMetadataEmbedded>;

const workplaceFields = {
  id: idField(asWorkplaceId),
  name: stringField(),
  icon: stringField(),
  defaultCurrencyCode: stringField(),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncWorkplacePayload>;

const workplaceSettingsFields = {
  workplaceId: workplaceIdField,
  autoSettlePeopleBalances: codec(boolean),
  automaticTransactionCapture: nullableField(capturePreferencesField()),
  openCaptureMerchants: arrayField(stringField()),
  captureDescriptionDefaults: mapStringValuesField(),
  captureCategoryDefaults: captureCategoryDefaultsField(),
  dismissedPatternIds: arrayField(stringField()),
  accountMatcherSuppressions: arrayField(suppressionField()),
  safeToSpendDays: numberField(),
} satisfies SyncFieldTable<SyncWorkplaceSettingsPayload>;

const accountFields = {
  id: accountIdField,
  workplaceId: workplaceIdField,
  name: stringField(),
  accountType: enumField(Object.values(AccountType)),
  accountSubtype: nullableField(enumField(Object.values(AccountSubtype))),
  currencyCode: stringField(),
  parentAccountId: nullableField(accountIdField),
  description: nullableField(stringField()),
  icon: nullableField(stringField()),
  color: nullableField(stringField()),
  orderNum: nullableField(numberField()),
  reconciledAt: nullableField(timestampField()),
  archivedAt: nullableField(timestampField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
  metadata: nullableField(fieldTable<SyncAccountMetadataEmbedded>(accountMetadataFields)),
} satisfies SyncFieldTable<SyncAccountPayload>;

const accountMatcherFields = {
  id: nonEmptyField(),
  workplaceId: workplaceIdField,
  accountId: accountIdField,
  definitionJson: stringField(),
  conditionsKey: stringField(),
  isEnabled: codec(boolean),
  provenance: stringField(),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncAccountMatcherPayload>;

const budgetFields = {
  id: budgetIdField,
  workplaceId: workplaceIdField,
  name: stringField(),
  amount: numberField(),
  currencyCode: stringField(),
  startMonth: stringField(),
  intervalType: nonEmptyField(),
  intervalN: integerField(),
  startDate: nullableField(timestampField()),
  recurrenceDay: nullableField(numberField()),
  recurrenceMonth: nullableField(numberField()),
  active: codec(boolean),
  assetAccountIds: accountIdsField(),
  scopes: arrayField(fieldTable<SyncBudgetScopeEmbedded>(budgetScopeFields)),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncBudgetPayload>;

const plannedPaymentFields = {
  id: idField(asPlannedPaymentId),
  workplaceId: workplaceIdField,
  name: stringField(),
  description: nullableField(stringField()),
  amount: numberField(),
  currencyCode: stringField(),
  fxMode: nullableField(enumField(['automatic', 'fixed', 'manual'] as const)),
  destinationAmount: nullableField(numberField()),
  fromAccountId: accountIdField,
  toAccountId: nullableField(accountIdField),
  intervalN: integerField(),
  intervalType: enumField(Object.values(PlannedPaymentInterval)),
  startDate: timestampField(),
  endDate: nullableField(timestampField()),
  nextOccurrence: timestampField(),
  status: enumField(Object.values(PlannedPaymentStatus)),
  isAutoPost: codec(boolean),
  recurrenceDay: nullableField(numberField()),
  recurrenceMonth: nullableField(numberField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies SyncFieldTable<SyncPlannedPaymentPayload>;

const journalFields = {
  id: idField(asJournalId),
  workplaceId: workplaceIdField,
  journalDate: timestampField(),
  description: nullableField(stringField()),
  notes: nullableField(stringField()),
  currencyCode: stringField(),
  status: enumField(Object.values(JournalStatus)),
  originalJournalId: nullableField(journalIdField),
  reversingJournalId: nullableField(journalIdField),
  plannedPaymentId: nullableField(plannedPaymentIdField),
  totalAmount: numberField(),
  transactionCount: integerField(),
  displayType: enumField(Object.values(JournalDisplayType)),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
  transactions: arrayField(fieldTable<SyncTransactionEmbedded>(transactionFields)),
  metadata: nullableField(fieldTable<SyncJournalMetadataEmbedded>(journalMetadataFields)),
} satisfies SyncFieldTable<SyncJournalPayload>;

const personFields = {
  id: idField(asPersonId),
  workplaceId: workplaceIdField,
  name: stringField(),
  notes: nullableField(stringField()),
  icon: nullableField(stringField()),
  color: nullableField(stringField()),
  defaultCurrencyCode: nullableField(stringField()),
  paymentHandle: nullableField(stringField()),
  phone: nullableField(stringField()),
  email: nullableField(stringField()),
  isPinned: nullableField(codec(boolean)),
  archivedAt: nullableField(timestampField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies SyncFieldTable<SyncPersonPayload>;

const personAccountFields = {
  id: idField(asPersonAccountId),
  workplaceId: workplaceIdField,
  personId: idField(asPersonId),
  accountId: accountIdField,
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies SyncFieldTable<SyncPersonAccountPayload>;

const openItemFields = {
  id: openItemIdField,
  workplaceId: workplaceIdField,
  personId: personIdField,
  originatingJournalId: journalIdField,
  accountId: accountIdField,
  direction: enumField(['receivable', 'payable'] as const),
  originalAmount: numberField(),
  currencyCode: stringField(),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies SyncFieldTable<SyncOpenItemPayload>;

const settlementAllocationFields = {
  id: idField(asSettlementAllocationId),
  workplaceId: workplaceIdField,
  personId: personIdField,
  openItemId: openItemIdField,
  settlementJournalId: journalIdField,
  accountId: accountIdField,
  allocationKind: enumField(['repayment', 'write_off', 'auto_settle'] as const),
  amount: numberField(),
  isActive: codec(boolean),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies SyncFieldTable<SyncSettlementAllocationPayload>;

const inboxFields = {
  id: nonEmptyField(),
  workplaceId: workplaceIdField,
  channel: enumField(['sms', 'voice'] as const),
  deviceSourceId: stringField(),
  inputDate: timestampField(),
  inputFingerprint: stringField(),
  parseStatus: enumField(Object.values(InboxParseStatus)),
  parsedAmount: nullableField(numberField()),
  parsedCurrencyCode: nullableField(stringField()),
  parsedMerchant: nullableField(stringField()),
  parsedAccountSource: nullableField(stringField()),
  referenceNumber: nullableField(stringField()),
  direction: enumField(Object.values(TransactionDirection)),
  processingStatus: enumField(Object.values(InboxProcessingStatus)),
  linkedJournalId: nullableField(journalIdField),
  duplicateJournalId: nullableField(journalIdField),
  duplicateConfidence: nullableField(numberField()),
  parseConfidence: nullableField(numberField()),
  parseReason: nullableField(stringField()),
  metadataJson: metadataJsonField(),
  firstSeenAt: timestampField(),
  lastScannedAt: timestampField(),
  processedAt: nullableField(timestampField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies SyncFieldTable<SyncInboxRecordPayload>;

export const SYNC_RECORD_PAYLOAD_CODECS = {
  workplace: fieldTable<SyncWorkplacePayload>(workplaceFields),
  workplace_settings: fieldTable<SyncWorkplaceSettingsPayload>(workplaceSettingsFields),
  account: fieldTable<SyncAccountPayload>(accountFields),
  account_matcher: fieldTable<SyncAccountMatcherPayload>(accountMatcherFields),
  budget: fieldTable<SyncBudgetPayload>(budgetFields),
  planned_payment: fieldTable<SyncPlannedPaymentPayload>(plannedPaymentFields),
  journal: fieldTable<SyncJournalPayload>(journalFields),
  person: fieldTable<SyncPersonPayload>(personFields),
  person_account: fieldTable<SyncPersonAccountPayload>(personAccountFields),
  open_item: fieldTable<SyncOpenItemPayload>(openItemFields),
  settlement_allocation: fieldTable<SyncSettlementAllocationPayload>(settlementAllocationFields),
  inbox_record: fieldTable<SyncInboxRecordPayload>(inboxFields),
} satisfies { [E in SyncRecordEntityType]: SyncValueCodec<SyncRecordPayloadMap[E]> };

export const SYNC_AUDIT_DETAILS_CODEC = fieldTable<SyncAuditEventDetails>({
  entityType: stringField(),
  entityId: nonEmptyField(),
  action: stringField(),
  changes: codec((value, label) => sanitizeSyncAuditChanges(string(value, label))),
  timestamp: numberField(),
  createdAt: timestampField(),
  source: nullableField(stringField()),
  eventType: nullableField(stringField()),
  correlationId: nullableField(stringField()),
});
