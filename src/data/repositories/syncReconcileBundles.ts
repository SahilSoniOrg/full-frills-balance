import {
  formatSyncAggregateKey as key,
  type SyncAggregateKey,
  type SyncEntityRows,
  type SyncWriteBundle,
} from '@/src/domain/sync/writeBundle';
import type { WorkplaceId } from '@/src/types/ids';

export function mergeSyncBundles(older: SyncWriteBundle, newer: SyncWriteBundle): SyncWriteBundle {
  const a = older.entities;
  const b = newer.entities;
  const byId = <T extends { id: string }>(
    first?: T[],
    second?: T[],
    drop?: (row: T) => boolean,
  ) => {
    if (!first && !second) return undefined;
    return [
      ...new Map(
        [...(first ?? []).filter(row => !drop?.(row)), ...(second ?? [])].map(row => [row.id, row]),
      ).values(),
    ];
  };
  const deletedBudgets = new Set(
    newer.tombstones.filter(row => row.entityType === 'budget').map(row => row.entityId),
  );
  const deletedMatchers = new Set(
    newer.tombstones.filter(row => row.entityType === 'account_matcher').map(row => row.entityId),
  );
  const accountClears = new Set(b.clearedAccountMetadataAccountIds);
  const scopeReplacements = new Set(b.replaceBudgetScopeBudgetIds);
  const removedMetadata = new Set(b.removedAccountMetadataIds);
  const removedScopes = new Set(b.removedBudgetScopeIds);
  const union = (first?: string[], second?: string[], keep?: string[]) => {
    if (!first && !second) return undefined;
    const values = new Set([...(first ?? []), ...(second ?? [])]);
    for (const id of keep ?? []) values.delete(id);
    return [...values];
  };
  return {
    entities: {
      workplace: b.workplace ?? a.workplace,
      workplaceSettings: b.workplaceSettings ?? a.workplaceSettings,
      accounts: byId(a.accounts, b.accounts),
      accountMetadata: byId(
        a.accountMetadata,
        b.accountMetadata,
        row => accountClears.has(row.accountId) || removedMetadata.has(row.id),
      ),
      accountMatchers: byId(a.accountMatchers, b.accountMatchers, row =>
        deletedMatchers.has(row.id),
      ),
      budgets: byId(a.budgets, b.budgets, row => deletedBudgets.has(row.id)),
      budgetScopes: byId(
        a.budgetScopes,
        b.budgetScopes,
        row =>
          deletedBudgets.has(row.budgetId) ||
          scopeReplacements.has(row.budgetId) ||
          removedScopes.has(row.id),
      ),
      plannedPayments: byId(a.plannedPayments, b.plannedPayments),
      journals: byId(a.journals, b.journals),
      transactions: byId(a.transactions, b.transactions),
      journalMetadata: byId(a.journalMetadata, b.journalMetadata),
      people: byId(a.people, b.people),
      personAccounts: byId(a.personAccounts, b.personAccounts),
      openItems: byId(a.openItems, b.openItems),
      settlementAllocations: byId(a.settlementAllocations, b.settlementAllocations),
      inboxRecords: byId(a.inboxRecords, b.inboxRecords),
      clearedAccountMetadataAccountIds: union(
        a.clearedAccountMetadataAccountIds,
        b.clearedAccountMetadataAccountIds,
      ),
      replaceBudgetScopeBudgetIds: union(
        a.replaceBudgetScopeBudgetIds,
        b.replaceBudgetScopeBudgetIds,
      ),
      removedAccountMetadataIds: union(
        a.removedAccountMetadataIds,
        b.removedAccountMetadataIds,
        b.accountMetadata?.map(row => row.id),
      ),
      removedBudgetScopeIds: union(
        a.removedBudgetScopeIds,
        b.removedBudgetScopeIds,
        b.budgetScopes?.map(row => row.id),
      ),
    },
    tombstones: [
      ...older.tombstones.filter(row =>
        row.entityType === 'budget'
          ? !b.budgets?.some(budget => budget.id === row.entityId)
          : !b.accountMatchers?.some(matcher => matcher.id === row.entityId),
      ),
      ...newer.tombstones,
    ],
  };
}

export function selectBundleRoots(
  workplaceId: WorkplaceId,
  bundle: SyncWriteBundle,
  include: (aggregateKey: SyncAggregateKey) => boolean,
  metadataOwners?: ReadonlyMap<string, string>,
  scopeOwners?: ReadonlyMap<string, string>,
): SyncWriteBundle {
  const e = bundle.entities;
  return {
    entities: {
      workplace: include(key('workplace', workplaceId)) ? e.workplace : undefined,
      workplaceSettings: include(key('workplace_settings', workplaceId))
        ? e.workplaceSettings
        : undefined,
      accounts: e.accounts?.filter(row => include(key('account', row.id))),
      accountMetadata: e.accountMetadata?.filter(row => include(key('account', row.accountId))),
      accountMatchers: e.accountMatchers?.filter(row => include(key('account_matcher', row.id))),
      budgets: e.budgets?.filter(row => include(key('budget', row.id))),
      budgetScopes: e.budgetScopes?.filter(row => include(key('budget', row.budgetId))),
      plannedPayments: e.plannedPayments?.filter(row => include(key('planned_payment', row.id))),
      journals: e.journals?.filter(row => include(key('journal', row.id))),
      transactions: e.transactions?.filter(row => include(key('journal', row.journalId))),
      journalMetadata: e.journalMetadata?.filter(row => include(key('journal', row.journalId))),
      people: e.people?.filter(row => include(key('person', row.id))),
      personAccounts: e.personAccounts?.filter(row => include(key('person_account', row.id))),
      openItems: e.openItems?.filter(row => include(key('journal', row.originatingJournalId))),
      settlementAllocations: e.settlementAllocations?.filter(row =>
        include(key('journal', row.settlementJournalId)),
      ),
      inboxRecords: e.inboxRecords?.filter(row => include(key('inbox_record', row.id))),
      clearedAccountMetadataAccountIds: e.clearedAccountMetadataAccountIds?.filter(id =>
        include(key('account', id)),
      ),
      replaceBudgetScopeBudgetIds: e.replaceBudgetScopeBudgetIds?.filter(id =>
        include(key('budget', id)),
      ),
      removedAccountMetadataIds: e.removedAccountMetadataIds?.filter(id => {
        const account = metadataOwners?.get(id);
        return !account || include(key('account', account));
      }),
      removedBudgetScopeIds: e.removedBudgetScopeIds?.filter(id => {
        const budget = scopeOwners?.get(id);
        return !budget || include(key('budget', budget));
      }),
    },
    tombstones: bundle.tombstones.filter(row => include(key(row.entityType, row.entityId))),
  };
}

export function bundleRowIds(
  entities: SyncWriteBundle['entities'],
  field: keyof SyncEntityRows,
): Set<string> {
  const rows = entities[field];
  if (Array.isArray(rows)) return new Set(rows.map(row => row.id));
  if (rows && 'id' in rows) return new Set([rows.id]);
  if (rows) return new Set([rows.workplaceId]);
  return new Set();
}

export function rebaseLocalBundle(
  proposed: SyncWriteBundle,
  before: SyncWriteBundle['entities'],
  accepted: SyncWriteBundle['entities'],
): { bundle: SyncWriteBundle; before: SyncWriteBundle['entities'] } {
  const rebasedBefore: SyncWriteBundle['entities'] = {};
  const entities = { ...proposed.entities };
  const assign = <T extends object>(row: T, prior: T | undefined, current: T | undefined): T => {
    if (!prior || !current) return row;
    const changes = Object.entries(row).filter(
      ([field, value]) => JSON.stringify(value) !== JSON.stringify(Reflect.get(prior, field)),
    );
    return Object.assign({}, current, Object.fromEntries(changes));
  };
  const mapRows = <T extends { id: string }>(
    rows: T[] | undefined,
    previous: T[] | undefined,
    current: T[] | undefined,
  ): { rows: T[] | undefined; priorRows: T[] | undefined } => {
    if (!rows && !previous) return { rows, priorRows: undefined };
    const known = new Map(current?.map(row => [row.id, row]));
    const original = new Map(previous?.map(row => [row.id, row]));
    const ids = new Set([...(rows ?? []).map(row => row.id), ...original.keys()]);
    return {
      rows: rows?.map(row => assign(row, original.get(row.id), known.get(row.id))),
      priorRows: [...ids].flatMap(id => {
        const row = known.get(id) ?? original.get(id);
        return row ? [row] : [];
      }),
    };
  };
  const e = proposed.entities;
  const fields = {
    accounts: mapRows(e.accounts, before.accounts, accepted.accounts),
    accountMetadata: mapRows(e.accountMetadata, before.accountMetadata, accepted.accountMetadata),
    accountMatchers: mapRows(e.accountMatchers, before.accountMatchers, accepted.accountMatchers),
    budgets: mapRows(e.budgets, before.budgets, accepted.budgets),
    budgetScopes: mapRows(e.budgetScopes, before.budgetScopes, accepted.budgetScopes),
    plannedPayments: mapRows(e.plannedPayments, before.plannedPayments, accepted.plannedPayments),
    journals: mapRows(e.journals, before.journals, accepted.journals),
    transactions: mapRows(e.transactions, before.transactions, accepted.transactions),
    journalMetadata: mapRows(e.journalMetadata, before.journalMetadata, accepted.journalMetadata),
    people: mapRows(e.people, before.people, accepted.people),
    personAccounts: mapRows(e.personAccounts, before.personAccounts, accepted.personAccounts),
    openItems: mapRows(e.openItems, before.openItems, accepted.openItems),
    settlementAllocations: mapRows(
      e.settlementAllocations,
      before.settlementAllocations,
      accepted.settlementAllocations,
    ),
    inboxRecords: mapRows(e.inboxRecords, before.inboxRecords, accepted.inboxRecords),
  };
  for (const [key, { rows, priorRows }] of Object.entries(fields)) {
    if (rows) Object.assign(entities, { [key]: rows });
    if (priorRows?.length) Object.assign(rebasedBefore, { [key]: priorRows });
  }
  if (e.workplace) {
    entities.workplace = assign(e.workplace, before.workplace, accepted.workplace);
    rebasedBefore.workplace = accepted.workplace ?? before.workplace;
  }
  if (e.workplaceSettings) {
    entities.workplaceSettings = assign(
      e.workplaceSettings,
      before.workplaceSettings,
      accepted.workplaceSettings,
    );
    rebasedBefore.workplaceSettings = accepted.workplaceSettings ?? before.workplaceSettings;
  }
  return { bundle: { entities, tombstones: proposed.tombstones }, before: rebasedBefore };
}
