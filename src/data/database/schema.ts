import { appSchema, tableSchema } from '@nozbe/watermelondb';
import { SYNC_TABLES } from './workplaceSyncSchema';
import { deviceSmsInboxTable } from './deviceSmsInboxSchema';
import { CREATE_LEDGER_READ_INDEXES_SQL, DROP_LEDGER_READ_INDEXES_SQL } from './ledgerReadIndexes';

export const schema = appSchema({
  version: 42,
  unsafeSql: (sql, kind) =>
    `${sql}\n${kind === 'drop_indices' ? DROP_LEDGER_READ_INDEXES_SQL : CREATE_LEDGER_READ_INDEXES_SQL}`,
  tables: [
    deviceSmsInboxTable,
    ...SYNC_TABLES.map(table => table.schema),

    tableSchema({
      name: 'accounts',
      columns: [
        { name: 'name', type: 'string' },
        { name: 'account_type', type: 'string', isIndexed: true }, // ASSET, LIABILITY, etc.
        { name: 'account_subtype', type: 'string', isOptional: true, isIndexed: true },
        { name: 'currency_code', type: 'string', isIndexed: true },
        { name: 'parent_account_id', type: 'string', isOptional: true, isIndexed: true },
        { name: 'description', type: 'string', isOptional: true },
        { name: 'icon', type: 'string', isOptional: true },
        // Custom per-account accent color (hex, e.g. '#7DD3A8'). Empty/null = derive from type.
        { name: 'color', type: 'string', isOptional: true },
        { name: 'order_num', type: 'number', isOptional: true, isIndexed: true },
        { name: 'reconciled_at', type: 'number', isOptional: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
        { name: 'archived_at', type: 'number', isOptional: true, isIndexed: true },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_accounts_workplace_id_check
BEFORE INSERT ON accounts
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on accounts');
END;`,
    }),
    tableSchema({
      name: 'balance_snapshots',
      columns: [
        { name: 'account_id', type: 'string', isIndexed: true },
        { name: 'transaction_id', type: 'string', isIndexed: true },
        { name: 'transaction_date', type: 'number', isIndexed: true },
        { name: 'absolute_balance', type: 'number' },
        { name: 'transaction_count', type: 'number' },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_balance_snapshots_workplace_id_check
BEFORE INSERT ON balance_snapshots
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on balance_snapshots');
END;`,
    }),
    tableSchema({
      name: 'balance_rebuild_intents',
      columns: [
        { name: 'account_id', type: 'string', isIndexed: true },
        { name: 'from_date', type: 'number' },
        { name: 'people_settlement_journal_date', type: 'number', isOptional: true },
        { name: 'revision', type: 'string' },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE UNIQUE INDEX IF NOT EXISTS balance_rebuild_intents_workplace_account
ON balance_rebuild_intents (workplace_id, account_id);
CREATE TRIGGER IF NOT EXISTS trg_balance_rebuild_intents_workplace_id_check
BEFORE INSERT ON balance_rebuild_intents
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on balance_rebuild_intents');
END;`,
    }),
    tableSchema({
      name: 'currencies',
      columns: [
        { name: 'code', type: 'string', isIndexed: true },
        { name: 'symbol', type: 'string' },
        { name: 'name', type: 'string' },
        { name: 'precision', type: 'number' },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
      ],
    }),
    tableSchema({
      name: 'journals',
      columns: [
        { name: 'journal_date', type: 'number', isIndexed: true }, // timestamp
        { name: 'description', type: 'string', isOptional: true, isIndexed: true },
        { name: 'notes', type: 'string', isOptional: true },
        { name: 'currency_code', type: 'string', isIndexed: true },
        { name: 'status', type: 'string', isIndexed: true }, // POSTED, REVERSED
        { name: 'original_journal_id', type: 'string', isOptional: true, isIndexed: true },
        { name: 'reversing_journal_id', type: 'string', isOptional: true, isIndexed: true },
        // Denormalized fields for list performance
        { name: 'total_amount', type: 'number' },
        { name: 'transaction_count', type: 'number' },
        { name: 'display_type', type: 'string' },
        { name: 'planned_payment_id', type: 'string', isOptional: true, isIndexed: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_journals_workplace_id_check
BEFORE INSERT ON journals
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on journals');
END;

-- P0 Compound Index for Journal List status filtering
CREATE INDEX IF NOT EXISTS idx_journals_active_wp_status ON journals (workplace_id, deleted_at, status);
`,
    }),
    tableSchema({
      name: 'transactions',
      columns: [
        { name: 'journal_id', type: 'string', isIndexed: true },
        { name: 'account_id', type: 'string', isIndexed: true },
        // Always positive. Stored as a DECIMAL float (e.g. 123.45), NOT integer
        // minor units. Rounding is centralised in src/domain/money/money.ts
        // (roundToPrecision / safeAdd / safeSubtract) — use those, never raw
        // arithmetic, to avoid float drift. See ADR-0003.
        { name: 'amount', type: 'number', isIndexed: true },
        { name: 'transaction_type', type: 'string' }, // DEBIT or CREDIT
        { name: 'currency_code', type: 'string', isIndexed: true },
        { name: 'transaction_date', type: 'number', isIndexed: true }, // timestamp
        { name: 'notes', type: 'string', isOptional: true },
        { name: 'exchange_rate', type: 'number', isOptional: true }, // For multi-currency transactions
        // Note: running_balance is a cache that can be rebuilt from transactions
        // It should only be written by rebuild process, not during normal operations
        { name: 'running_balance', type: 'number', isOptional: true, isIndexed: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_transactions_workplace_id_check
BEFORE INSERT ON transactions
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on transactions');
END;

-- P0 Compound Index for Dashboard/Account List hydration
CREATE INDEX IF NOT EXISTS idx_transactions_active_wp_date ON transactions (workplace_id, deleted_at, transaction_date);
CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON transactions (account_id, deleted_at, transaction_date);
`,
    }),
    tableSchema({
      name: 'exchange_rates',
      columns: [
        { name: 'from_currency', type: 'string', isIndexed: true },
        { name: 'to_currency', type: 'string', isIndexed: true },
        { name: 'rate', type: 'number' },
        { name: 'effective_date', type: 'number', isIndexed: true },
        { name: 'requested_date', type: 'number', isOptional: true, isIndexed: true },
        { name: 'source', type: 'string' }, // API source name
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
      ],
    }),
    tableSchema({
      name: 'audit_logs',
      columns: [
        { name: 'entity_type', type: 'string', isIndexed: true },
        { name: 'entity_id', type: 'string', isIndexed: true },
        { name: 'action', type: 'string' }, // CREATE, UPDATE, DELETE
        { name: 'changes', type: 'string' }, // JSON of before/after
        { name: 'timestamp', type: 'number', isIndexed: true },
        { name: 'created_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
        { name: 'source', type: 'string', isOptional: true },
        { name: 'event_type', type: 'string', isOptional: true },
        { name: 'correlation_id', type: 'string', isOptional: true },
        { name: 'acting_user_id', type: 'string', isOptional: true },
        { name: 'origin_device_id', type: 'string', isOptional: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_audit_logs_workplace_id_check
BEFORE INSERT ON audit_logs
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on audit_logs');
END;

CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_timeline
ON audit_logs (workplace_id, timestamp DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_entity_timeline
ON audit_logs (workplace_id, entity_type, entity_id, timestamp DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_type_timeline
ON audit_logs (workplace_id, entity_type, timestamp DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_source_timeline
ON audit_logs (workplace_id, source, timestamp DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_event_timeline
ON audit_logs (workplace_id, event_type, timestamp DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_correlation_timeline
ON audit_logs (workplace_id, correlation_id, timestamp DESC, id DESC);`,
    }),
    tableSchema({
      name: 'budgets',
      columns: [
        { name: 'name', type: 'string' },
        { name: 'amount', type: 'number' },
        { name: 'currency_code', type: 'string', isIndexed: true },
        { name: 'start_month', type: 'string', isIndexed: true }, // YYYY-MM
        { name: 'interval_type', type: 'string' }, // MONTHLY, WEEKLY, etc.
        { name: 'interval_n', type: 'number' },
        { name: 'start_date', type: 'number', isOptional: true },
        { name: 'recurrence_day', type: 'number', isOptional: true },
        { name: 'recurrence_month', type: 'number', isOptional: true },
        { name: 'active', type: 'boolean' },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'asset_account_ids', type: 'string', isOptional: true },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_budgets_workplace_id_check
BEFORE INSERT ON budgets
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on budgets');
END;`,
    }),
    tableSchema({
      name: 'budget_scopes',
      columns: [
        { name: 'budget_id', type: 'string', isIndexed: true },
        { name: 'account_id', type: 'string', isIndexed: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_budget_scopes_workplace_id_check
BEFORE INSERT ON budget_scopes
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on budget_scopes');
END;`,
    }),
    tableSchema({
      name: 'account_metadata',
      columns: [
        { name: 'account_id', type: 'string', isIndexed: true },
        { name: 'statement_day', type: 'number', isOptional: true },
        { name: 'due_day', type: 'number', isOptional: true },
        { name: 'minimum_payment_amount', type: 'number', isOptional: true },
        { name: 'minimum_balance_amount', type: 'number', isOptional: true },
        { name: 'credit_limit_amount', type: 'number', isOptional: true },
        { name: 'apr_bps', type: 'number', isOptional: true },
        { name: 'emi_day', type: 'number', isOptional: true },
        { name: 'loan_tenure_months', type: 'number', isOptional: true },
        { name: 'autopay_enabled', type: 'boolean', isOptional: true },
        { name: 'grace_period_days', type: 'number', isOptional: true },
        { name: 'pay_from_account_id', type: 'string', isOptional: true },
        { name: 'min_payment_only', type: 'boolean', isOptional: true },
        { name: 'minimum_payment_percent', type: 'number', isOptional: true },
        { name: 'notes', type: 'string', isOptional: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_account_metadata_workplace_id_check
BEFORE INSERT ON account_metadata
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on account_metadata');
END;`,
    }),
    tableSchema({
      name: 'planned_payments',
      columns: [
        { name: 'name', type: 'string' },
        { name: 'description', type: 'string', isOptional: true },
        { name: 'amount', type: 'number' },
        { name: 'fx_mode', type: 'string', isOptional: true },
        { name: 'destination_amount', type: 'number', isOptional: true },
        { name: 'currency_code', type: 'string', isIndexed: true },
        { name: 'from_account_id', type: 'string', isIndexed: true },
        { name: 'to_account_id', type: 'string', isOptional: true, isIndexed: true },
        { name: 'interval_n', type: 'number' },
        { name: 'interval_type', type: 'string' }, // DAILY, WEEKLY, etc.
        { name: 'start_date', type: 'number', isIndexed: true },
        { name: 'end_date', type: 'number', isOptional: true },
        { name: 'next_occurrence', type: 'number', isIndexed: true },
        { name: 'status', type: 'string', isIndexed: true }, // ACTIVE, PAUSED, COMPLETED
        { name: 'is_auto_post', type: 'boolean' },
        { name: 'recurrence_day', type: 'number', isOptional: true },
        { name: 'recurrence_month', type: 'number', isOptional: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_planned_payments_workplace_id_check
BEFORE INSERT ON planned_payments
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on planned_payments');
END;`,
    }),
    tableSchema({
      name: 'journal_metadata',
      columns: [
        { name: 'journal_id', type: 'string', isIndexed: true },
        { name: 'import_source', type: 'string' },
        { name: 'original_sms_id', type: 'string', isOptional: true },
        { name: 'original_sms_sender', type: 'string', isOptional: true },
        { name: 'original_sms_body', type: 'string', isOptional: true },
        { name: 'metadata_json', type: 'string', isOptional: true },
        { name: 'reference_number', type: 'string', isOptional: true, isIndexed: true },
        { name: 'capture_review_state', type: 'string', isOptional: true, isIndexed: true },
        { name: 'has_historical_sms_evidence', type: 'boolean', isOptional: true, isIndexed: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_journal_metadata_workplace_id_check
BEFORE INSERT ON journal_metadata
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on journal_metadata');
END;`,
    }),
    tableSchema({
      name: 'transaction_inbox_records',
      columns: [
        { name: 'channel', type: 'string', isIndexed: true },
        { name: 'device_source_id', type: 'string', isIndexed: true },
        { name: 'sender_address', type: 'string', isOptional: true, isIndexed: true },
        { name: 'raw_body', type: 'string', isOptional: true },
        { name: 'input_date', type: 'number', isIndexed: true },
        { name: 'input_fingerprint', type: 'string', isIndexed: true },
        { name: 'parse_status', type: 'string', isIndexed: true },
        { name: 'parsed_amount', type: 'number', isOptional: true },
        { name: 'parsed_currency_code', type: 'string', isOptional: true },
        { name: 'parsed_merchant', type: 'string', isOptional: true },
        { name: 'parsed_account_source', type: 'string', isOptional: true },
        { name: 'reference_number', type: 'string', isOptional: true },
        { name: 'direction', type: 'string', isIndexed: true },
        { name: 'processing_status', type: 'string', isIndexed: true },
        { name: 'linked_journal_id', type: 'string', isOptional: true, isIndexed: true },
        { name: 'duplicate_journal_id', type: 'string', isOptional: true, isIndexed: true },
        { name: 'duplicate_confidence', type: 'number', isOptional: true },
        { name: 'parse_confidence', type: 'number', isOptional: true },
        { name: 'parse_reason', type: 'string', isOptional: true },
        { name: 'metadata_json', type: 'string', isOptional: true },
        { name: 'first_seen_at', type: 'number', isIndexed: true },
        { name: 'last_scanned_at', type: 'number', isIndexed: true },
        { name: 'processed_at', type: 'number', isOptional: true, isIndexed: true },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql => `${sql};
CREATE TRIGGER IF NOT EXISTS trg_transaction_inbox_records_workplace_id_check
BEFORE INSERT ON transaction_inbox_records
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on transaction_inbox_records');
END;`,
    }),
    tableSchema({
      name: 'account_matchers',
      columns: [
        { name: 'account_id', type: 'string', isIndexed: true },
        { name: 'definition_json', type: 'string' },
        { name: 'conditions_key', type: 'string', isIndexed: true },
        { name: 'is_enabled', type: 'boolean' },
        { name: 'provenance', type: 'string' },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'workplace_id', type: 'string', isIndexed: true },
      ],
      unsafeSql: sql =>
        `${sql};\nCREATE TRIGGER IF NOT EXISTS trg_account_matchers_workplace_id_check BEFORE INSERT ON account_matchers FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on account_matchers'); END;`,
    }),
    tableSchema({
      name: 'workplaces',
      columns: [
        { name: 'name', type: 'string' },
        { name: 'created_at', type: 'number', isIndexed: true },
        { name: 'updated_at', type: 'number' },
        { name: 'icon', type: 'string', isOptional: true },
        { name: 'default_currency_code', type: 'string', isOptional: false },
        { name: 'settings_json', type: 'string', isOptional: true },
      ],
    }),
    ...(['people', 'person_accounts', 'open_items', 'settlement_allocations'] as const).map(name =>
      tableSchema({
        name,
        columns:
          name === 'people'
            ? [
                { name: 'name', type: 'string', isIndexed: true },
                { name: 'notes', type: 'string', isOptional: true },
                { name: 'icon', type: 'string', isOptional: true },
                { name: 'color', type: 'string', isOptional: true },
                { name: 'default_currency_code', type: 'string', isOptional: true },
                { name: 'payment_handle', type: 'string', isOptional: true },
                { name: 'phone', type: 'string', isOptional: true },
                { name: 'email', type: 'string', isOptional: true },
                { name: 'is_pinned', type: 'boolean', isOptional: true },
                { name: 'archived_at', type: 'number', isOptional: true, isIndexed: true },
                { name: 'created_at', type: 'number', isIndexed: true },
                { name: 'updated_at', type: 'number' },
                { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
                { name: 'workplace_id', type: 'string', isIndexed: true },
              ]
            : name === 'person_accounts'
              ? [
                  { name: 'person_id', type: 'string', isIndexed: true },
                  { name: 'account_id', type: 'string', isIndexed: true },
                  { name: 'created_at', type: 'number', isIndexed: true },
                  { name: 'updated_at', type: 'number' },
                  { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
                  { name: 'workplace_id', type: 'string', isIndexed: true },
                ]
              : name === 'open_items'
                ? [
                    { name: 'person_id', type: 'string', isIndexed: true },
                    { name: 'originating_journal_id', type: 'string', isIndexed: true },
                    { name: 'account_id', type: 'string', isIndexed: true },
                    { name: 'direction', type: 'string' },
                    { name: 'original_amount', type: 'number' },
                    { name: 'currency_code', type: 'string', isIndexed: true },
                    { name: 'created_at', type: 'number', isIndexed: true },
                    { name: 'updated_at', type: 'number' },
                    { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
                    { name: 'workplace_id', type: 'string', isIndexed: true },
                  ]
                : [
                    { name: 'person_id', type: 'string', isIndexed: true },
                    { name: 'open_item_id', type: 'string', isIndexed: true },
                    { name: 'settlement_journal_id', type: 'string', isIndexed: true },
                    { name: 'account_id', type: 'string', isIndexed: true },
                    { name: 'allocation_kind', type: 'string' },
                    { name: 'amount', type: 'number' },
                    { name: 'is_active', type: 'boolean', isIndexed: true },
                    { name: 'created_at', type: 'number', isIndexed: true },
                    { name: 'updated_at', type: 'number' },
                    { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
                    { name: 'workplace_id', type: 'string', isIndexed: true },
                  ],
        unsafeSql: sql =>
          `${sql};\nCREATE TRIGGER IF NOT EXISTS trg_${name}_workplace_id_check BEFORE INSERT ON ${name} FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on ${name}'); END;${name === 'person_accounts' ? '\nCREATE UNIQUE INDEX IF NOT EXISTS person_accounts_active_wp_account ON person_accounts (workplace_id, account_id) WHERE deleted_at IS NULL;' : ''}${name === 'open_items' ? '\nCREATE UNIQUE INDEX IF NOT EXISTS open_items_active_wp_journal_account ON open_items (workplace_id, originating_journal_id, account_id) WHERE deleted_at IS NULL;' : ''}`,
      }),
    ),
  ],
});
