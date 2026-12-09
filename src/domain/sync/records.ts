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
  JournalDisplayType,
  JournalStatus,
  PlannedPaymentInterval,
  PlannedPaymentStatus,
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
}

type FieldDecoder<T> = (value: unknown, label: string) => T;

type DecodeFieldTable<T extends object> = {
  [K in keyof T]-?: FieldDecoder<unknown>;
};

function decodeObject<T extends object>(fields: DecodeFieldTable<T>): FieldDecoder<T> {
  return (value, label) => {
    const source = object(value, label);
    const result: Record<string, unknown> = {};
    for (const [key, decode] of Object.entries(fields) as [string, FieldDecoder<unknown>][]) {
      if (!(key in source)) {
        throw new SyncContractValidationError(`Missing ${label}.${key}`);
      }
      result[key] = decode(source[key], `${label}.${key}`);
    }
    return result as T;
  };
}

function stringField(): FieldDecoder<string> {
  return (value, label) => string(value, label);
}

function nonEmptyField(): FieldDecoder<string> {
  return (value, label) => nonEmptyString(value, label);
}

function idField<T extends string>(brand: (value: string) => T): FieldDecoder<T> {
  return (value, label) => brand(nonEmptyString(value, label));
}

function numberField(): FieldDecoder<number> {
  return (value, label) => number(value, label);
}

function integerField(): FieldDecoder<number> {
  return (value, label) => integer(value, label);
}

function timestampField(): FieldDecoder<number> {
  return (value, label) => timestamp(value, label);
}

function booleanField(): FieldDecoder<boolean> {
  return (value, label) => boolean(value, label);
}

function nullableField<T>(inner: FieldDecoder<T>): FieldDecoder<T | null> {
  return (value, label) => nullable(value, label, inner);
}

function enumField<T extends string>(values: readonly T[]): FieldDecoder<T> {
  return (value, label) => oneOf(value, label, values);
}

function arrayField<T>(inner: FieldDecoder<T>): FieldDecoder<T[]> {
  return (value, label) => array(value, label, inner);
}

function mapStringValuesField(): FieldDecoder<Record<string, string>> {
  return (value, label) => {
    const row = object(value, label);
    const result: Record<string, string> = {};
    for (const [key, entry] of Object.entries(row)) result[key] = string(entry, `${label}.${key}`);
    return result;
  };
}

function accountIdsField(): FieldDecoder<AccountId[]> {
  return (value, label) =>
    array(value, label, (entry, entryLabel) => asAccountId(nonEmptyString(entry, entryLabel)));
}

function metadataJsonField(): FieldDecoder<string | null> {
  return (value, label) => {
    if (value == null || value === '') return null;
    const raw = string(value, label);
    try {
      return JSON.stringify(scrubSyncValue(JSON.parse(raw)));
    } catch {
      return null;
    }
  };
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

function captureCategoryDefaultsField(): FieldDecoder<CaptureCategoryDefault[]> {
  return value => parseCategoryDefaults(value);
}

function suppressionField(): FieldDecoder<AccountMatcherSuppression> {
  return (value, label) => {
    const row = object(value, label);
    return {
      accountId: asAccountId(nonEmptyString(row.accountId, `${label}.accountId`)),
      conditionsKey: string(row.conditionsKey, `${label}.conditionsKey`),
      reason: oneOf(row.reason, `${label}.reason`, ['dismissed', 'forgotten']),
    };
  };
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
    // Preserve privacy policy: drop email-channel capture sources from journal metadata.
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

/** Privacy scrub for local journal payloads before push (no field-table revalidation). */
export function scrubEncodedJournalPayload(payload: SyncJournalPayload): SyncJournalPayload {
  if (!payload.metadata) return payload;
  const importSource =
    payload.metadata.importSource === 'email' ? null : payload.metadata.importSource;
  const metadataJson =
    payload.metadata.metadataJson == null || payload.metadata.metadataJson === ''
      ? null
      : scrubMetadataJson(payload.metadata.metadataJson);
  return {
    ...payload,
    metadata: {
      ...payload.metadata,
      importSource,
      metadataJson,
    },
  };
}

/** Privacy scrub for audit change payloads before push (no field-table revalidation). */
export function scrubEncodedAuditDetails(details: SyncAuditEventDetails): SyncAuditEventDetails {
  return {
    ...details,
    changes: sanitizeSyncAuditChanges(details.changes),
  };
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
  autopayEnabled: nullableField(booleanField()),
  gracePeriodDays: nullableField(numberField()),
  payFromAccountId: nullableField(accountIdField),
  minPaymentOnly: nullableField(booleanField()),
  minimumPaymentPercent: nullableField(numberField()),
  notes: nullableField(stringField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies DecodeFieldTable<SyncAccountMetadataEmbedded>;

const budgetScopeFields = {
  id: nonEmptyField(),
  accountId: accountIdField,
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies DecodeFieldTable<SyncBudgetScopeEmbedded>;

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
} satisfies DecodeFieldTable<SyncTransactionEmbedded>;

const journalMetadataFields = {
  id: nonEmptyField(),
  importSource: nullableField((value, label) =>
    string(value, label) === 'email' ? null : string(value, label),
  ),
  originalSmsId: nullableField(stringField()),
  metadataJson: metadataJsonField(),
  referenceNumber: nullableField(stringField()),
  captureReviewState: nullableField(stringField()),
  hasHistoricalSmsEvidence: nullableField(booleanField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies DecodeFieldTable<SyncJournalMetadataEmbedded>;

const workplaceFields = {
  id: idField(asWorkplaceId),
  name: stringField(),
  icon: stringField(),
  defaultCurrencyCode: stringField(),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies DecodeFieldTable<SyncWorkplacePayload>;

const workplaceSettingsFields = {
  workplaceId: workplaceIdField,
  autoSettlePeopleBalances: booleanField(),
  automaticTransactionCapture: nullableField(capturePreferences),
  openCaptureMerchants: arrayField(stringField()),
  captureDescriptionDefaults: mapStringValuesField(),
  captureCategoryDefaults: captureCategoryDefaultsField(),
  dismissedPatternIds: arrayField(stringField()),
  accountMatcherSuppressions: arrayField(suppressionField()),
  safeToSpendDays: numberField(),
} satisfies DecodeFieldTable<SyncWorkplaceSettingsPayload>;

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
  metadata: nullableField(decodeObject<SyncAccountMetadataEmbedded>(accountMetadataFields)),
} satisfies DecodeFieldTable<SyncAccountPayload>;

const accountMatcherFields = {
  id: nonEmptyField(),
  workplaceId: workplaceIdField,
  accountId: accountIdField,
  definitionJson: stringField(),
  conditionsKey: stringField(),
  isEnabled: booleanField(),
  provenance: stringField(),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies DecodeFieldTable<SyncAccountMatcherPayload>;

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
  active: booleanField(),
  assetAccountIds: accountIdsField(),
  scopes: arrayField(decodeObject<SyncBudgetScopeEmbedded>(budgetScopeFields)),
  createdAt: timestampField(),
  updatedAt: timestampField(),
} satisfies DecodeFieldTable<SyncBudgetPayload>;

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
  isAutoPost: booleanField(),
  recurrenceDay: nullableField(numberField()),
  recurrenceMonth: nullableField(numberField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies DecodeFieldTable<SyncPlannedPaymentPayload>;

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
  transactions: arrayField(decodeObject<SyncTransactionEmbedded>(transactionFields)),
  metadata: nullableField(decodeObject<SyncJournalMetadataEmbedded>(journalMetadataFields)),
} satisfies DecodeFieldTable<SyncJournalPayload>;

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
  isPinned: nullableField(booleanField()),
  archivedAt: nullableField(timestampField()),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies DecodeFieldTable<SyncPersonPayload>;

const personAccountFields = {
  id: idField(asPersonAccountId),
  workplaceId: workplaceIdField,
  personId: idField(asPersonId),
  accountId: accountIdField,
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies DecodeFieldTable<SyncPersonAccountPayload>;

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
} satisfies DecodeFieldTable<SyncOpenItemPayload>;

const settlementAllocationFields = {
  id: idField(asSettlementAllocationId),
  workplaceId: workplaceIdField,
  personId: personIdField,
  openItemId: openItemIdField,
  settlementJournalId: journalIdField,
  accountId: accountIdField,
  allocationKind: enumField(['repayment', 'write_off', 'auto_settle'] as const),
  amount: numberField(),
  isActive: booleanField(),
  createdAt: timestampField(),
  updatedAt: timestampField(),
  deletedAt: nullableField(timestampField()),
} satisfies DecodeFieldTable<SyncSettlementAllocationPayload>;

export const SYNC_RECORD_PAYLOAD_DECODERS = {
  workplace: decodeObject<SyncWorkplacePayload>(workplaceFields),
  workplace_settings: decodeObject<SyncWorkplaceSettingsPayload>(workplaceSettingsFields),
  account: decodeObject<SyncAccountPayload>(accountFields),
  account_matcher: decodeObject<SyncAccountMatcherPayload>(accountMatcherFields),
  budget: decodeObject<SyncBudgetPayload>(budgetFields),
  planned_payment: decodeObject<SyncPlannedPaymentPayload>(plannedPaymentFields),
  journal: decodeObject<SyncJournalPayload>(journalFields),
  person: decodeObject<SyncPersonPayload>(personFields),
  person_account: decodeObject<SyncPersonAccountPayload>(personAccountFields),
  open_item: decodeObject<SyncOpenItemPayload>(openItemFields),
  settlement_allocation: decodeObject<SyncSettlementAllocationPayload>(settlementAllocationFields),
} satisfies {
  [E in SyncRecordEntityType]: FieldDecoder<SyncRecordPayloadMap[E]>;
};

export const decodeSyncAuditDetails = decodeObject<SyncAuditEventDetails>({
  entityType: stringField(),
  entityId: nonEmptyField(),
  action: stringField(),
  changes: (value, label) => sanitizeSyncAuditChanges(string(value, label)),
  timestamp: numberField(),
  createdAt: timestampField(),
  source: nullableField(stringField()),
  eventType: nullableField(stringField()),
  correlationId: nullableField(stringField()),
});
