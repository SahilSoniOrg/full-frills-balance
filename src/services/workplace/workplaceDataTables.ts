/**
 * Single registry for workplace backup export and workplace-scoped purge/swap.
 */

export type WorkplaceDataTableTask = {
  name: string;
  table: string;
  purgeOnly?: true;
};

export const WORKPLACE_DATA_TABLES: readonly WorkplaceDataTableTask[] = [
  { name: 'People', table: 'people' },
  { name: 'Person Accounts', table: 'person_accounts' },
  { name: 'Open Items', table: 'open_items' },
  { name: 'Settlement Allocations', table: 'settlement_allocations' },
  { name: 'Account Matchers', table: 'account_matchers' },
  { name: 'Accounts', table: 'accounts' },
  { name: 'Journals', table: 'journals' },
  { name: 'Entries', table: 'transactions' },
  { name: 'Audit Logs', table: 'audit_logs' },
  { name: 'Budgets', table: 'budgets' },
  { name: 'Budget Scopes', table: 'budget_scopes' },
  { name: 'Metadata', table: 'account_metadata' },
  { name: 'Planned Payments', table: 'planned_payments' },
  { name: 'Journal Metadata', table: 'journal_metadata' },
  { name: 'Inbox', table: 'transaction_inbox_records' },
  { name: 'Balance Snapshots', table: 'balance_snapshots' },
  { name: 'Workplace Sync States', table: 'workplace_sync_states', purgeOnly: true },
  { name: 'Sync Outbox Actions', table: 'sync_outbox_actions', purgeOnly: true },
  { name: 'Sync Entity Revisions', table: 'sync_entity_revisions', purgeOnly: true },
  { name: 'Sync Conflicts', table: 'sync_conflicts', purgeOnly: true },
  { name: 'Workplace Settings', table: 'workplace_settings', purgeOnly: true },
  { name: 'Pending Balance Rebuilds', table: 'balance_rebuild_intents', purgeOnly: true },
] as const;

/** Tables with workplace_id — used for workplace purge and replacement. */
export const WORKPLACE_SCOPED_TABLE_NAMES: readonly string[] = WORKPLACE_DATA_TABLES.map(
  ({ table }) => table,
);
