import { AppConfig } from '@/src/constants/app-config';
import type { EnqueueSyncOutboxActionInput } from '@/src/data/repositories/SyncOutboxRepository';
import {
  parseCategoryDefaults,
  type CaptureCategoryDefault,
} from '@/src/domain/transaction-intelligence/categoryDefaults';
import {
  unionSuppressions,
  type AccountMatcherSuppression,
  type AutomaticTransactionCapturePreferences,
  type WorkplacePreferences,
} from '@/src/services/preferences/workplaceTypes';
import {
  formatSyncAggregateKey,
  type SyncAggregateKey,
  type SyncAuditEventPayload,
} from '@/src/services/sync/outboxContracts';
import type { WorkplaceId } from '@/src/types/ids';

export const SYNCED_WORKPLACE_PREFERENCE_KEYS = [
  'autoSettlePeopleBalances',
  'automaticTransactionCapture',
  'openCaptureMerchants',
  'captureDescriptionDefaults',
  'captureCategoryDefaults',
  'dismissedPatternIds',
  'accountMatcherSuppressions',
  'safeToSpendDays',
] as const;

type SyncedWorkplacePreferenceKey = (typeof SYNCED_WORKPLACE_PREFERENCE_KEYS)[number];
export type SyncedWorkplaceSettings = Pick<WorkplacePreferences, SyncedWorkplacePreferenceKey>;

const DEFAULT_SYNCED_WORKPLACE_SETTINGS: SyncedWorkplaceSettings = {
  dismissedPatternIds: [],
  safeToSpendDays: AppConfig.defaults.safeToSpendDays,
};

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

interface SyncWorkplaceSettingsUpdatePayload {
  workplaceSettings: SyncWorkplaceSettingsPayload;
}

function pickSyncedWorkplaceSettings(
  input: Partial<WorkplacePreferences>,
): Partial<SyncedWorkplaceSettings> {
  const picked: Partial<SyncedWorkplaceSettings> = {};
  for (const key of SYNCED_WORKPLACE_PREFERENCE_KEYS) {
    if (key in input) {
      (picked as Record<string, unknown>)[key] = input[key];
    }
  }
  return picked;
}

export function hasSyncedWorkplacePreferenceValues(input: Partial<WorkplacePreferences>): boolean {
  return SYNCED_WORKPLACE_PREFERENCE_KEYS.some(key => key in input);
}

export function sanitizeSyncedWorkplaceSettings(
  input: Partial<WorkplacePreferences>,
): Partial<SyncedWorkplaceSettings> {
  const sanitized = pickSyncedWorkplaceSettings(input);

  if ('autoSettlePeopleBalances' in sanitized) {
    sanitized.autoSettlePeopleBalances =
      typeof sanitized.autoSettlePeopleBalances === 'boolean'
        ? sanitized.autoSettlePeopleBalances
        : undefined;
  }
  if ('captureCategoryDefaults' in sanitized) {
    sanitized.captureCategoryDefaults = parseCategoryDefaults(sanitized.captureCategoryDefaults);
  }
  if ('captureDescriptionDefaults' in sanitized) {
    const value = sanitized.captureDescriptionDefaults;
    sanitized.captureDescriptionDefaults =
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).filter(
              ([key, description]) =>
                !!key &&
                typeof description === 'string' &&
                !!description.trim() &&
                description.length <= 200,
            ),
          )
        : {};
  }
  if ('openCaptureMerchants' in sanitized) {
    sanitized.openCaptureMerchants = Array.isArray(sanitized.openCaptureMerchants)
      ? [
          ...new Set(
            sanitized.openCaptureMerchants
              .filter((value): value is string => typeof value === 'string' && !!value.trim())
              .map(value => value.trim().toLowerCase()),
          ),
        ]
      : [];
  }
  if ('automaticTransactionCapture' in sanitized) {
    const value = sanitized.automaticTransactionCapture;
    if (value === undefined) {
      sanitized.automaticTransactionCapture = undefined;
    } else {
      const enabledAt = value?.enabledAt;
      sanitized.automaticTransactionCapture = {
        enabled:
          value?.enabled === true &&
          typeof enabledAt === 'number' &&
          Number.isFinite(enabledAt) &&
          enabledAt > 0,
        enabledAt:
          typeof enabledAt === 'number' && Number.isFinite(enabledAt) && enabledAt > 0
            ? enabledAt
            : undefined,
        uncategorizedAccountIds: Object.fromEntries(
          Object.entries(value?.uncategorizedAccountIds ?? {}).filter(
            ([key, id]) =>
              /^(expense|income):[A-Z]{3}$/.test(key) && typeof id === 'string' && id.length > 0,
          ),
        ),
      };
    }
  }
  if ('dismissedPatternIds' in sanitized) {
    sanitized.dismissedPatternIds = Array.isArray(sanitized.dismissedPatternIds)
      ? [
          ...new Set(
            sanitized.dismissedPatternIds.filter(
              (id): id is string => typeof id === 'string' && id.length > 0,
            ),
          ),
        ]
      : [];
  }
  if ('accountMatcherSuppressions' in sanitized) {
    const value = sanitized.accountMatcherSuppressions;
    sanitized.accountMatcherSuppressions = Array.isArray(value)
      ? unionSuppressions(
          value.filter(
            item =>
              !!item &&
              typeof item.accountId === 'string' &&
              item.accountId.length > 0 &&
              typeof item.conditionsKey === 'string' &&
              (item.reason === 'dismissed' || item.reason === 'forgotten'),
          ),
        )
      : [];
  }
  if ('safeToSpendDays' in sanitized && ![30, 60, 90].includes(sanitized.safeToSpendDays ?? 0)) {
    sanitized.safeToSpendDays = AppConfig.defaults.safeToSpendDays;
  }

  return sanitized;
}

/** Adapts a wire settings payload for projection. Value cleanup stays in the preferences store. */
export function toProjectableSyncedSettings(
  settings: SyncWorkplaceSettingsPayload,
): SyncedWorkplaceSettings {
  return {
    autoSettlePeopleBalances: settings.autoSettlePeopleBalances,
    automaticTransactionCapture: settings.automaticTransactionCapture ?? undefined,
    openCaptureMerchants: settings.openCaptureMerchants,
    captureDescriptionDefaults: settings.captureDescriptionDefaults,
    captureCategoryDefaults: settings.captureCategoryDefaults,
    dismissedPatternIds: settings.dismissedPatternIds,
    accountMatcherSuppressions: settings.accountMatcherSuppressions,
    safeToSpendDays: settings.safeToSpendDays,
  };
}

export function normalizeSyncedWorkplaceSettings(
  input: Partial<WorkplacePreferences>,
): SyncedWorkplaceSettings {
  return {
    ...DEFAULT_SYNCED_WORKPLACE_SETTINGS,
    ...sanitizeSyncedWorkplaceSettings(input),
  };
}

export function serializeSyncWorkplaceSettings(
  workplaceId: WorkplaceId,
  settings: SyncedWorkplaceSettings,
): SyncWorkplaceSettingsPayload {
  const normalized = normalizeSyncedWorkplaceSettings(settings);
  return {
    workplaceId,
    autoSettlePeopleBalances: normalized.autoSettlePeopleBalances ?? false,
    automaticTransactionCapture: normalized.automaticTransactionCapture
      ? {
          enabled: normalized.automaticTransactionCapture.enabled,
          ...(normalized.automaticTransactionCapture.enabledAt !== undefined
            ? { enabledAt: normalized.automaticTransactionCapture.enabledAt }
            : {}),
          uncategorizedAccountIds: {
            ...normalized.automaticTransactionCapture.uncategorizedAccountIds,
          },
        }
      : null,
    openCaptureMerchants: [...(normalized.openCaptureMerchants ?? [])],
    captureDescriptionDefaults: { ...(normalized.captureDescriptionDefaults ?? {}) },
    captureCategoryDefaults: (normalized.captureCategoryDefaults ?? []).map(item => ({
      merchant: item.merchant,
      financialAccountId: item.financialAccountId,
      kind: item.kind,
      currencyCode: item.currencyCode,
      categoryAccountId: item.categoryAccountId,
      ...(item.conflictingCategoryAccountIds?.length
        ? { conflictingCategoryAccountIds: [...item.conflictingCategoryAccountIds] }
        : {}),
    })),
    dismissedPatternIds: [...normalized.dismissedPatternIds],
    accountMatcherSuppressions: (normalized.accountMatcherSuppressions ?? []).map(item => ({
      accountId: item.accountId,
      conditionsKey: item.conditionsKey,
      reason: item.reason,
    })),
    safeToSpendDays: normalized.safeToSpendDays,
  };
}

export function extractWorkplaceSettingsAccountDependencies(
  settings: SyncedWorkplaceSettings,
): SyncAggregateKey[] {
  const accountIds = new Set<string>();
  const addId = (id: string | undefined) => {
    if (typeof id === 'string' && id.length > 0) accountIds.add(id);
  };

  for (const id of Object.values(
    settings.automaticTransactionCapture?.uncategorizedAccountIds ?? {},
  )) {
    addId(id);
  }
  for (const item of settings.captureCategoryDefaults ?? []) {
    addId(item.financialAccountId);
    addId(item.categoryAccountId);
    for (const conflictId of item.conflictingCategoryAccountIds ?? []) {
      addId(conflictId);
    }
  }
  for (const item of settings.accountMatcherSuppressions ?? []) {
    addId(item.accountId);
  }

  return [...accountIds]
    .sort((left, right) => left.localeCompare(right))
    .map(id => formatSyncAggregateKey('account', id));
}

export function buildWorkplaceSettingsOutboxInput(
  workplaceId: WorkplaceId,
  settings: SyncedWorkplaceSettings,
  options?: {
    clientEditedAt?: number;
    auditEvents?: readonly SyncAuditEventPayload[];
  },
): EnqueueSyncOutboxActionInput {
  const normalized = normalizeSyncedWorkplaceSettings(settings);
  return {
    workplaceId,
    kind: 'workplace_settings.update',
    primaryAggregateKey: formatSyncAggregateKey('workplace_settings', workplaceId),
    dependencies: extractWorkplaceSettingsAccountDependencies(normalized),
    payload: {
      workplaceSettings: serializeSyncWorkplaceSettings(workplaceId, normalized),
    } satisfies SyncWorkplaceSettingsUpdatePayload,
    auditEvents: [...(options?.auditEvents ?? [])],
    clientEditedAt: options?.clientEditedAt ?? Date.now(),
  };
}
