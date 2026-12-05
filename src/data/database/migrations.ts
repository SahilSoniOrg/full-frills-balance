import {
  workplaceSyncStatesColumns,
  workplaceSyncStatesSql,
  syncOutboxActionsColumns,
  syncOutboxActionsSql,
  syncEntityRevisionsColumns,
  syncEntityRevisionsSql,
  workplaceSettingsColumns,
  workplaceSettingsSql,
  syncConflictsColumns,
  syncConflictsSql,
} from './workplaceSyncSchema';
import { AppConfig } from '@/src/constants';
import { deviceSmsInboxColumns } from './deviceSmsInboxSchema';
import { CREATE_LEDGER_READ_INDEXES_SQL } from './ledgerReadIndexes';
import {
  addColumns,
  createTable,
  schemaMigrations,
  unsafeExecuteSql,
} from '@nozbe/watermelondb/Schema/migrations';

// JSON1 is unavailable on older Android system SQLite builds. Escape identity strings
// with core SQLite functions; transaction metadata is deliberately not copied into the Device feed.
function sqliteJsonString(column: string): string {
  let escaped = `replace(replace(${column}, char(92), char(92) || char(92)), char(34), char(92) || char(34))`;
  for (const [code, suffix] of [
    [8, 'b'],
    [9, 't'],
    [10, 'n'],
    [12, 'f'],
    [13, 'r'],
  ] as const) {
    escaped = `replace(${escaped}, char(${code}), char(92) || '${suffix}')`;
  }
  return `char(34) || ${escaped} || char(34)`;
}

const defaultWorkplaceId = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
  const r = (Math.random() * 16) | 0;
  const v = c === 'x' ? r : (r & 0x3) | 0x8;
  return v.toString(16);
});

export const migrations = schemaMigrations({
  migrations: [
    {
      toVersion: 2,
      steps: [
        // Add exchange_rate to transactions for multi-currency support
        addColumns({
          table: 'transactions',
          columns: [{ name: 'exchange_rate', type: 'number', isOptional: true }],
        }),
        // New table for storing historical exchange rates
        createTable({
          name: 'exchange_rates',
          columns: [
            { name: 'from_currency', type: 'string', isIndexed: true },
            { name: 'to_currency', type: 'string', isIndexed: true },
            { name: 'rate', type: 'number' },
            { name: 'effective_date', type: 'number', isIndexed: true },
            { name: 'source', type: 'string' }, // API source
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
        // New table for audit trail
        createTable({
          name: 'audit_logs',
          columns: [
            { name: 'entity_type', type: 'string', isIndexed: true },
            { name: 'entity_id', type: 'string', isIndexed: true },
            { name: 'action', type: 'string' }, // CREATE, UPDATE, DELETE
            { name: 'changes', type: 'string' }, // JSON of before/after
            { name: 'timestamp', type: 'number', isIndexed: true },
            { name: 'created_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 3,
      steps: [
        addColumns({
          table: 'journals',
          columns: [
            { name: 'total_amount', type: 'number' },
            { name: 'transaction_count', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 4,
      steps: [
        addColumns({
          table: 'journals',
          columns: [{ name: 'display_type', type: 'string' }],
        }),
      ],
    },
    {
      toVersion: 5,
      steps: [
        addColumns({
          table: 'accounts',
          columns: [{ name: 'order_num', type: 'number', isOptional: true, isIndexed: true }],
        }),
      ],
    },
    {
      toVersion: 6,
      steps: [
        addColumns({
          table: 'accounts',
          columns: [{ name: 'icon', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 7,
      steps: [
        createTable({
          name: 'budgets',
          columns: [
            { name: 'name', type: 'string' },
            { name: 'amount', type: 'number' },
            { name: 'currency_code', type: 'string', isIndexed: true },
            { name: 'start_month', type: 'string', isIndexed: true },
            { name: 'active', type: 'boolean' },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
        createTable({
          name: 'budget_scopes',
          columns: [
            { name: 'budget_id', type: 'string', isIndexed: true },
            { name: 'account_id', type: 'string', isIndexed: true },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 8,
      steps: [
        addColumns({
          table: 'accounts',
          columns: [{ name: 'account_subtype', type: 'string', isOptional: true, isIndexed: true }],
        }),
        unsafeExecuteSql(`
                  UPDATE accounts
                  SET account_subtype = CASE account_type
                    WHEN 'ASSET' THEN 'CASH'
                    WHEN 'LIABILITY' THEN 'CREDIT_CARD'
                    WHEN 'EQUITY' THEN 'OPENING_BALANCE'
                    WHEN 'INCOME' THEN 'SALARY'
                    WHEN 'EXPENSE' THEN 'FOOD'
                    ELSE 'OTHER'
                  END
                  WHERE account_subtype IS NULL OR account_subtype = '';
                `),
        createTable({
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
            { name: 'notes', type: 'string', isOptional: true },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 9,
      steps: [
        addColumns({
          table: 'journals',
          columns: [
            { name: 'planned_payment_id', type: 'string', isOptional: true, isIndexed: true },
          ],
        }),
        createTable({
          name: 'planned_payments',
          columns: [
            { name: 'name', type: 'string' },
            { name: 'description', type: 'string', isOptional: true },
            { name: 'amount', type: 'number' },
            { name: 'currency_code', type: 'string', isIndexed: true },
            { name: 'from_account_id', type: 'string', isIndexed: true },
            { name: 'to_account_id', type: 'string', isOptional: true, isIndexed: true },
            { name: 'interval_n', type: 'number' },
            { name: 'interval_type', type: 'string' },
            { name: 'start_date', type: 'number', isIndexed: true },
            { name: 'end_date', type: 'number', isOptional: true },
            { name: 'next_occurrence', type: 'number', isIndexed: true },
            { name: 'status', type: 'string' },
            { name: 'is_auto_post', type: 'boolean' },
            { name: 'recurrence_day', type: 'number', isOptional: true },
            { name: 'recurrence_month', type: 'number', isOptional: true },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
            { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
          ],
        }),
      ],
    },
    {
      toVersion: 10,
      steps: [
        createTable({
          name: 'balance_snapshots',
          columns: [
            { name: 'account_id', type: 'string', isIndexed: true },
            { name: 'transaction_id', type: 'string', isIndexed: true },
            { name: 'transaction_date', type: 'number', isIndexed: true },
            { name: 'absolute_balance', type: 'number' },
            { name: 'transaction_count', type: 'number' },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 11,
      steps: [
        createTable({
          name: 'journal_metadata',
          columns: [
            { name: 'journal_id', type: 'string', isIndexed: true },
            { name: 'import_source', type: 'string' },
            { name: 'original_sms_id', type: 'string', isOptional: true },
            { name: 'original_sms_sender', type: 'string', isOptional: true },
            { name: 'original_sms_body', type: 'string', isOptional: true },
            { name: 'metadata_json', type: 'string', isOptional: true },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 12,
      steps: [
        createTable({
          name: 'sms_auto_post_rules',
          columns: [
            { name: 'sender_match', type: 'string', isIndexed: true },
            { name: 'body_match', type: 'string', isOptional: true },
            { name: 'source_account_id', type: 'string', isIndexed: true },
            { name: 'category_account_id', type: 'string', isIndexed: true },
            { name: 'is_active', type: 'boolean' },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
      ],
    },
    {
      toVersion: 13,
      steps: [
        createTable({
          name: 'sms_inbox_records',
          columns: [
            { name: 'device_sms_id', type: 'string', isIndexed: true },
            { name: 'sender_address', type: 'string', isIndexed: true },
            { name: 'raw_body', type: 'string' },
            { name: 'sms_date', type: 'number', isIndexed: true },
            { name: 'sms_fingerprint', type: 'string', isIndexed: true },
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
          ],
        }),
        addColumns({
          table: 'sms_auto_post_rules',
          columns: [
            { name: 'conditions_json', type: 'string', isOptional: true },
            { name: 'actions_json', type: 'string', isOptional: true },
            { name: 'priority', type: 'number', isOptional: true, isIndexed: true },
          ],
        }),
      ],
    },
    {
      toVersion: 14,
      steps: [
        addColumns({
          table: 'accounts',
          columns: [{ name: 'reconciled_at', type: 'number', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 15,
      steps: [
        addColumns({
          table: 'account_metadata',
          columns: [{ name: 'pay_from_account_id', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 16,
      steps: [
        addColumns({
          table: 'budgets',
          columns: [{ name: 'asset_account_ids', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 17,
      steps: [
        addColumns({
          table: 'account_metadata',
          columns: [
            { name: 'min_payment_only', type: 'boolean', isOptional: true },
            { name: 'minimum_payment_percent', type: 'number', isOptional: true },
          ],
        }),
      ],
    },
    {
      toVersion: 18,
      steps: [
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transactions_chronological 
          ON transactions (account_id, transaction_date, created_at, id) 
          WHERE deleted_at IS NULL;
        `),
      ],
    },
    {
      toVersion: 19,
      steps: [
        unsafeExecuteSql(`DROP INDEX IF EXISTS idx_transactions_chronological;`),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transactions_high_perf 
          ON transactions (account_id, transaction_date DESC, created_at DESC, id DESC) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_journals_status_active 
          ON journals (status, deleted_at) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_exchange_rates_lookup 
          ON exchange_rates (from_currency, to_currency, effective_date DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_history 
          ON audit_logs (entity_type, entity_id, timestamp DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_planned_payments_active 
          ON planned_payments (status, deleted_at, next_occurrence ASC) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_journals_main_ledger 
          ON journals (status, deleted_at, journal_date DESC) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transactions_amount 
          ON transactions (amount) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_balance_snapshots_chronological 
          ON balance_snapshots (account_id, transaction_date DESC, created_at DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_budgets_active_sorted 
          ON budgets (active, start_month DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_sms_inbox_chronological 
          ON sms_inbox_records (sms_date DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_accounts_ordered 
          ON accounts (deleted_at, order_num ASC) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transactions_global_chronological 
          ON transactions (transaction_date DESC, created_at DESC, id DESC) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_journals_dedup 
          ON journals (total_amount, journal_date) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transactions_by_journal 
          ON transactions (journal_id, transaction_date, created_at) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_sms_inbox_pending 
          ON sms_inbox_records (processing_status, sms_date DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_planned_payments_upcoming 
          ON planned_payments (deleted_at, next_occurrence ASC) 
          WHERE deleted_at IS NULL;
        `),
      ],
    },
    {
      toVersion: 20,
      steps: [
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transactions_high_perf 
          ON transactions (account_id, transaction_date DESC, created_at DESC, id DESC) 
          WHERE deleted_at IS NULL;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_balance_snapshots_chronological 
          ON balance_snapshots (account_id, transaction_date DESC, created_at DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_journals_main_ledger 
          ON journals (status, deleted_at, journal_date DESC) 
          WHERE deleted_at IS NULL;
        `),
      ],
    },
    {
      toVersion: 21,
      steps: [
        addColumns({
          table: 'budgets',
          columns: [
            { name: 'interval_type', type: 'string' },
            { name: 'interval_n', type: 'number' },
            { name: 'start_date', type: 'number', isOptional: true },
            { name: 'recurrence_day', type: 'number', isOptional: true },
            { name: 'recurrence_month', type: 'number', isOptional: true },
          ],
        }),
      ],
    },
    {
      toVersion: 22,
      steps: [
        addColumns({
          table: 'journals',
          columns: [{ name: 'notes', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 23,
      steps: [
        createTable({
          name: 'workplaces',
          columns: [
            { name: 'name', type: 'string' },
            { name: 'icon', type: 'string', isOptional: true },
            { name: 'default_currency_code', type: 'string', isOptional: false },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
          ],
        }),
        addColumns({
          table: 'accounts',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'balance_snapshots',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'journals',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'transactions',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'audit_logs',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'budgets',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'budget_scopes',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'account_metadata',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'planned_payments',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'journal_metadata',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'sms_auto_post_rules',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        addColumns({
          table: 'sms_inbox_records',
          columns: [{ name: 'workplace_id', type: 'string', isIndexed: true }],
        }),
        unsafeExecuteSql(`
          INSERT INTO workplaces (id, name, icon, default_currency_code, created_at, updated_at)
          SELECT '${defaultWorkplaceId}', 'Personal workplace', 'briefcase', '${AppConfig.defaultCurrency}', ${Date.now()}, ${Date.now()}
          WHERE (SELECT COUNT(*) FROM workplaces) = 0;
        `),
        unsafeExecuteSql(`UPDATE accounts SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`),
        unsafeExecuteSql(
          `UPDATE balance_snapshots SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(`UPDATE journals SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`),
        unsafeExecuteSql(
          `UPDATE transactions SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(
          `UPDATE audit_logs SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(`UPDATE budgets SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`),
        unsafeExecuteSql(
          `UPDATE budget_scopes SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(
          `UPDATE account_metadata SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(
          `UPDATE planned_payments SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(
          `UPDATE journal_metadata SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(
          `UPDATE sms_auto_post_rules SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(
          `UPDATE sms_inbox_records SET workplace_id = (SELECT id FROM workplaces LIMIT 1);`,
        ),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_accounts_workplace_id_check
          BEFORE INSERT ON accounts FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on accounts'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_balance_snapshots_workplace_id_check
          BEFORE INSERT ON balance_snapshots FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on balance_snapshots'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_journals_workplace_id_check
          BEFORE INSERT ON journals FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on journals'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_transactions_workplace_id_check
          BEFORE INSERT ON transactions FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on transactions'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_audit_logs_workplace_id_check
          BEFORE INSERT ON audit_logs FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on audit_logs'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_budgets_workplace_id_check
          BEFORE INSERT ON budgets FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on budgets'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_budget_scopes_workplace_id_check
          BEFORE INSERT ON budget_scopes FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on budget_scopes'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_account_metadata_workplace_id_check
          BEFORE INSERT ON account_metadata FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on account_metadata'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_planned_payments_workplace_id_check
          BEFORE INSERT ON planned_payments FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on planned_payments'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_journal_metadata_workplace_id_check
          BEFORE INSERT ON journal_metadata FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on journal_metadata'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_sms_auto_post_rules_workplace_id_check
          BEFORE INSERT ON sms_auto_post_rules FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on sms_auto_post_rules'); END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_sms_inbox_records_workplace_id_check
          BEFORE INSERT ON sms_inbox_records FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on sms_inbox_records'); END;
        `),
      ],
    },
    {
      toVersion: 24,
      steps: [
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_journals_description 
          ON journals (description) 
          WHERE deleted_at IS NULL AND description IS NOT NULL;
        `),
      ],
    },
    {
      toVersion: 25,
      steps: [
        unsafeExecuteSql(`
      CREATE INDEX IF NOT EXISTS idx_transactions_workplace_account_chrono
      ON transactions (
        workplace_id,
        account_id,
        transaction_date DESC,
        created_at DESC,
        id DESC
      )
      WHERE deleted_at IS NULL;
    `),

        unsafeExecuteSql(`
      CREATE INDEX IF NOT EXISTS idx_transactions_workplace_journal
      ON transactions (
        workplace_id,
        journal_id,
        transaction_date DESC
      )
      WHERE deleted_at IS NULL;
    `),

        unsafeExecuteSql(`
      CREATE INDEX IF NOT EXISTS idx_journals_workplace_status_chrono
      ON journals (
        workplace_id,
        status,
        journal_date DESC,
        created_at DESC,
        id DESC
      )
      WHERE deleted_at IS NULL;
    `),

        unsafeExecuteSql(`
      CREATE INDEX IF NOT EXISTS idx_balance_snapshots_workplace_account
      ON balance_snapshots (
        workplace_id,
        account_id,
        transaction_date DESC
      );
    `),

        unsafeExecuteSql(`
      CREATE INDEX IF NOT EXISTS idx_sms_inbox_workplace_processing
      ON sms_inbox_records (
        workplace_id,
        processing_status,
        sms_date DESC
      );
    `),

        unsafeExecuteSql(`
      CREATE INDEX IF NOT EXISTS idx_planned_payments_workplace_next
      ON planned_payments (
        workplace_id,
        status,
        next_occurrence ASC
      )
      WHERE deleted_at IS NULL;
    `),
      ],
    },
    {
      toVersion: 26,
      steps: [
        unsafeExecuteSql(`
      CREATE TRIGGER IF NOT EXISTS trg_transactions_journal_workplace_match
      BEFORE INSERT ON transactions
      FOR EACH ROW
      WHEN (
        SELECT workplace_id
        FROM journals
        WHERE id = NEW.journal_id
      ) != NEW.workplace_id
      BEGIN
        SELECT RAISE(ABORT, 'Transaction workplace mismatch with journal');
      END;
    `),

        unsafeExecuteSql(`
      CREATE TRIGGER IF NOT EXISTS trg_transactions_account_workplace_match
      BEFORE INSERT ON transactions
      FOR EACH ROW
      WHEN (
        SELECT workplace_id
        FROM accounts
        WHERE id = NEW.account_id
      ) != NEW.workplace_id
      BEGIN
        SELECT RAISE(ABORT, 'Transaction workplace mismatch with account');
      END;
    `),

        unsafeExecuteSql(`
      CREATE TRIGGER IF NOT EXISTS trg_budget_scopes_budget_workplace_match
      BEFORE INSERT ON budget_scopes
      FOR EACH ROW
      WHEN (
        SELECT workplace_id
        FROM budgets
        WHERE id = NEW.budget_id
      ) != NEW.workplace_id
      BEGIN
        SELECT RAISE(ABORT, 'Budget scope workplace mismatch');
      END;
    `),

        unsafeExecuteSql(`
      CREATE TRIGGER IF NOT EXISTS trg_budget_scopes_account_workplace_match
      BEFORE INSERT ON budget_scopes
      FOR EACH ROW
      WHEN (
        SELECT workplace_id
        FROM accounts
        WHERE id = NEW.account_id
      ) != NEW.workplace_id
      BEGIN
        SELECT RAISE(ABORT, 'Budget scope account workplace mismatch');
      END;
    `),

        unsafeExecuteSql(`
      CREATE TRIGGER IF NOT EXISTS trg_planned_payments_from_account_match
      BEFORE INSERT ON planned_payments
      FOR EACH ROW
      WHEN (
        SELECT workplace_id
        FROM accounts
        WHERE id = NEW.from_account_id
      ) != NEW.workplace_id
      BEGIN
        SELECT RAISE(ABORT, 'Planned payment source account workplace mismatch');
      END;
    `),
      ],
    },
    {
      toVersion: 27,
      steps: [
        unsafeExecuteSql(
          'CREATE INDEX IF NOT EXISTS idx_transactions_active_wp_date ON transactions (workplace_id, deleted_at, transaction_date);',
        ),
        unsafeExecuteSql(
          'CREATE INDEX IF NOT EXISTS idx_transactions_account_date ON transactions (account_id, deleted_at, transaction_date);',
        ),
        unsafeExecuteSql(
          'CREATE INDEX IF NOT EXISTS idx_journals_active_wp_status ON journals (workplace_id, deleted_at, status);',
        ),
      ],
    },
    {
      toVersion: 28,
      steps: [
        createTable({
          name: 'transaction_auto_post_rules',
          columns: [
            { name: 'channels_json', type: 'string', isOptional: true },
            { name: 'sender_match', type: 'string', isOptional: true, isIndexed: true },
            { name: 'body_match', type: 'string', isOptional: true },
            { name: 'conditions_json', type: 'string', isOptional: true },
            { name: 'actions_json', type: 'string', isOptional: true },
            { name: 'priority', type: 'number', isOptional: true, isIndexed: true },
            { name: 'source_account_id', type: 'string', isIndexed: true },
            { name: 'category_account_id', type: 'string', isIndexed: true },
            { name: 'is_active', type: 'boolean' },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
            { name: 'workplace_id', type: 'string', isIndexed: true },
          ],
        }),
        createTable({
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
        }),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_transaction_auto_post_rules_workplace_id_check
          BEFORE INSERT ON transaction_auto_post_rules
          FOR EACH ROW
          WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
          BEGIN
            SELECT RAISE(ABORT, 'Workplace ID cannot be empty on transaction_auto_post_rules');
          END;
        `),
        unsafeExecuteSql(`
          CREATE TRIGGER IF NOT EXISTS trg_transaction_inbox_records_workplace_id_check
          BEFORE INSERT ON transaction_inbox_records
          FOR EACH ROW
          WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
          BEGIN
            SELECT RAISE(ABORT, 'Workplace ID cannot be empty on transaction_inbox_records');
          END;
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_transaction_inbox_records_workplace_processing
          ON transaction_inbox_records (
            workplace_id,
            processing_status,
            input_date DESC
          );
        `),
        unsafeExecuteSql(`
          INSERT INTO transaction_auto_post_rules (
            id, sender_match, body_match, conditions_json, actions_json, priority, 
            source_account_id, category_account_id, is_active, created_at, updated_at, workplace_id, channels_json
          )
          SELECT 
            id, sender_match, body_match, conditions_json, actions_json, priority, 
            source_account_id, category_account_id, is_active, created_at, updated_at, workplace_id, '["sms"]'
          FROM sms_auto_post_rules;
        `),
        unsafeExecuteSql(`
          INSERT INTO transaction_inbox_records (
            id, channel, device_source_id, sender_address, raw_body, input_date, input_fingerprint,
            parse_status, parsed_amount, parsed_currency_code, parsed_merchant, parsed_account_source,
            reference_number, direction, processing_status, linked_journal_id, duplicate_journal_id,
            duplicate_confidence, parse_confidence, parse_reason, metadata_json, first_seen_at,
            last_scanned_at, processed_at, created_at, updated_at, workplace_id
          )
          SELECT 
            id, 'sms', device_sms_id, sender_address, raw_body, sms_date, sms_fingerprint,
            parse_status, parsed_amount, parsed_currency_code, parsed_merchant, parsed_account_source,
            reference_number, direction, processing_status, linked_journal_id, duplicate_journal_id,
            duplicate_confidence, parse_confidence, parse_reason, metadata_json, first_seen_at,
            last_scanned_at, processed_at, created_at, updated_at, workplace_id
          FROM sms_inbox_records;
        `),
        unsafeExecuteSql('DROP TABLE IF EXISTS sms_auto_post_rules;'),
        unsafeExecuteSql('DROP TABLE IF EXISTS sms_inbox_records;'),
      ],
    },
    {
      toVersion: 29,
      steps: [
        addColumns({
          table: 'journal_metadata',
          columns: [
            { name: 'reference_number', type: 'string', isOptional: true, isIndexed: true },
          ],
        }),
        unsafeExecuteSql(`
          UPDATE journal_metadata
          SET reference_number = UPPER(REPLACE(json_extract(metadata_json, '$.referenceNumber'), ' ', ''))
          WHERE metadata_json IS NOT NULL
            AND json_extract(metadata_json, '$.referenceNumber') IS NOT NULL
            AND json_extract(metadata_json, '$.referenceNumber') != '';
        `),
        unsafeExecuteSql(`
          UPDATE transaction_inbox_records
          SET reference_number = UPPER(REPLACE(reference_number, ' ', ''))
          WHERE reference_number IS NOT NULL;
        `),
      ],
    },
    {
      toVersion: 30,
      steps: [
        addColumns({
          table: 'accounts',
          columns: [{ name: 'archived_at', type: 'number', isOptional: true, isIndexed: true }],
        }),
      ],
    },
    {
      toVersion: 31,
      steps: [
        addColumns({
          table: 'accounts',
          columns: [{ name: 'color', type: 'string', isOptional: true }],
        }),
      ],
    },
    {
      toVersion: 32,
      steps: [
        addColumns({
          table: 'exchange_rates',
          columns: [{ name: 'requested_date', type: 'number', isOptional: true, isIndexed: true }],
        }),
      ],
    },
    {
      toVersion: 33,
      steps: [
        addColumns({
          table: 'audit_logs',
          columns: [
            { name: 'source', type: 'string', isOptional: true },
            { name: 'event_type', type: 'string', isOptional: true },
            { name: 'correlation_id', type: 'string', isOptional: true },
          ],
        }),
        unsafeExecuteSql(`
          UPDATE audit_logs
          SET
            source = CASE
              WHEN json_valid(changes) THEN COALESCE(json_extract(changes, '$.source'), 'app')
              ELSE 'app'
            END,
            event_type = CASE
              WHEN json_valid(changes) THEN COALESCE(
                json_extract(changes, '$.eventType'),
                lower(entity_type) || '.' || lower(action)
              )
              ELSE lower(entity_type) || '.' || lower(action)
            END,
            correlation_id = CASE
              WHEN json_valid(changes) THEN json_extract(changes, '$.correlationId')
              ELSE NULL
            END;
        `),
        unsafeExecuteSql(`
          UPDATE audit_logs
          SET entity_type = lower(entity_type)
          WHERE entity_type <> lower(entity_type);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_timeline
          ON audit_logs (workplace_id, timestamp DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_entity_timeline
          ON audit_logs (workplace_id, entity_type, entity_id, timestamp DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_type_timeline
          ON audit_logs (workplace_id, entity_type, timestamp DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_source_timeline
          ON audit_logs (workplace_id, source, timestamp DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_event_timeline
          ON audit_logs (workplace_id, event_type, timestamp DESC, id DESC);
        `),
        unsafeExecuteSql(`
          CREATE INDEX IF NOT EXISTS idx_audit_logs_workplace_correlation_timeline
          ON audit_logs (workplace_id, correlation_id, timestamp DESC, id DESC);
        `),
        // Schema 33 is unreleased: include Device SMS ownership in the 32 -> 33 upgrade.
        createTable({ name: 'device_sms_inbox_records', columns: deviceSmsInboxColumns }),
        // Keep a single Device feed, preserving the oldest identity and per-Workplace review decisions.
        unsafeExecuteSql(`
          INSERT INTO device_sms_inbox_records (
            id, _status, _changed, device_source_id, sender_address, raw_body,
            input_date, input_fingerprint, parse_status, parsed_amount, parsed_currency_code,
            parsed_merchant, parsed_account_source, reference_number, direction,
            parse_confidence, parse_reason, review_states_json, notification_state,
            notification_origin, first_seen_at, last_scanned_at, created_at, updated_at
          )
          SELECT MIN(id), 'created', '', device_source_id, MAX(sender_address), MAX(raw_body),
            MIN(input_date), input_fingerprint, parse_status, parsed_amount, parsed_currency_code,
            parsed_merchant, parsed_account_source, reference_number, direction,
            parse_confidence, parse_reason,
            '{' || group_concat(
              ${sqliteJsonString('workplace_id')} || ':{"processingStatus":"' ||
              CASE WHEN processing_status IN ('imported','auto_posted','dismissed')
                THEN 'pending' ELSE processing_status END || '","duplicateJournalId":' ||
              CASE WHEN duplicate_journal_id IS NULL THEN 'null' ELSE ${sqliteJsonString('duplicate_journal_id')} END ||
              ',"duplicateConfidence":' || COALESCE(duplicate_confidence, 'null') || '}',
              ','
            ) || '}',  'none', 'initial', MIN(first_seen_at), MAX(last_scanned_at),
            MIN(created_at), MAX(updated_at)
          FROM transaction_inbox_records
          WHERE channel = 'sms' AND _status <> 'deleted'
          GROUP BY device_source_id;
        `),
        unsafeExecuteSql(`
          DELETE FROM transaction_inbox_records
          WHERE channel = 'sms' AND processing_status NOT IN ('imported','auto_posted','dismissed');
        `),
      ],
    },
    {
      toVersion: 34,
      steps: [
        addColumns({
          table: 'planned_payments',
          columns: [
            { name: 'fx_mode', type: 'string', isOptional: true },
            { name: 'destination_amount', type: 'number', isOptional: true },
          ],
        }),
      ],
    },
    {
      toVersion: 35,
      steps: [unsafeExecuteSql(CREATE_LEDGER_READ_INDEXES_SQL)],
    },
    {
      toVersion: 36,
      steps: [
        createTable({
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
        }),
        unsafeExecuteSql(`
CREATE TRIGGER IF NOT EXISTS trg_account_matchers_workplace_id_check
BEFORE INSERT ON account_matchers
FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN
  SELECT RAISE(ABORT, 'Workplace ID cannot be empty on account_matchers');
END;`),
      ],
    },
    {
      toVersion: 37,
      steps: [
        unsafeExecuteSql('DROP TABLE IF EXISTS transaction_auto_post_rules;'),
        unsafeExecuteSql('DROP TABLE IF EXISTS sms_auto_post_rules;'),
      ],
    },
    {
      toVersion: 38,
      steps: [
        addColumns({
          table: 'journal_metadata',
          columns: [
            { name: 'capture_review_state', type: 'string', isOptional: true, isIndexed: true },
            {
              name: 'has_historical_sms_evidence',
              type: 'boolean',
              isOptional: true,
              isIndexed: true,
            },
          ],
        }),
        // Project queryable capture flags from the JSON audit payload. CASE keeps
        // malformed legacy JSON from aborting the upgrade. Derive review state from
        // allocations to match readCaptureMetadata; its stored summary is not trusted.
        unsafeExecuteSql(`
          UPDATE journal_metadata
          SET capture_review_state = CASE
            WHEN json_valid(metadata_json) = 0 THEN NULL
            WHEN COALESCE(json_type(metadata_json, '$.transactionCapture'), '') != 'object' THEN NULL
            WHEN json_extract(metadata_json, '$.transactionCapture.version') IS NOT 1 THEN NULL
            WHEN COALESCE(json_extract(metadata_json, '$.transactionCapture.economicKind'), '')
              NOT IN ('expense', 'income', 'transfer') THEN NULL
            WHEN COALESCE(json_extract(metadata_json, '$.transactionCapture.reviewState'), '')
              NOT IN ('needs_categorization', 'confirmed', 'defaulted', 'not_applicable') THEN NULL
            WHEN COALESCE(json_type(metadata_json, '$.transactionCapture.allocations'), '') != 'array' THEN NULL
            WHEN json_array_length(metadata_json, '$.transactionCapture.allocations') = 0 THEN
              CASE
                WHEN json_extract(metadata_json, '$.transactionCapture.economicKind') = 'transfer'
                  THEN 'not_applicable'
                ELSE 'needs_categorization'
              END
            WHEN NOT EXISTS (
              SELECT 1
              FROM json_each(metadata_json, '$.transactionCapture.allocations') AS allocation
              WHERE CASE
                WHEN allocation.type != 'object' THEN 1
                WHEN json_extract(allocation.value, '$.origin') = 'user'
                  AND json_type(allocation.value, '$.confirmedAt') IS NOT NULL THEN 0
                ELSE 1
              END = 1
            ) THEN 'confirmed'
            WHEN NOT EXISTS (
              SELECT 1
              FROM json_each(metadata_json, '$.transactionCapture.allocations') AS allocation
              WHERE CASE
                WHEN allocation.type != 'object' THEN 1
                WHEN json_extract(allocation.value, '$.origin') = 'default' THEN 0
                WHEN json_extract(allocation.value, '$.origin') = 'user'
                  AND json_type(allocation.value, '$.confirmedAt') IS NOT NULL THEN 0
                ELSE 1
              END = 1
            ) THEN 'defaulted'
            ELSE 'needs_categorization'
          END
          WHERE metadata_json IS NOT NULL;
        `),
        unsafeExecuteSql(`
          UPDATE journal_metadata
          SET has_historical_sms_evidence = CASE
            WHEN json_valid(metadata_json) = 0 THEN NULL
            WHEN json_extract(metadata_json, '$.historicalSmsEvidence') IS NOT NULL THEN 1
            ELSE NULL
          END
          WHERE metadata_json IS NOT NULL;
        `),
      ],
    },
    {
      toVersion: 39,
      steps: [
        createTable({
          name: 'balance_rebuild_intents',
          columns: [
            { name: 'account_id', type: 'string', isIndexed: true },
            { name: 'from_date', type: 'number' },
            { name: 'revision', type: 'string' },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
            { name: 'workplace_id', type: 'string', isIndexed: true },
          ],
        }),
        unsafeExecuteSql(`
CREATE UNIQUE INDEX IF NOT EXISTS balance_rebuild_intents_workplace_account
ON balance_rebuild_intents (workplace_id, account_id);
CREATE TRIGGER IF NOT EXISTS trg_balance_rebuild_intents_workplace_id_check
BEFORE INSERT ON balance_rebuild_intents FOR EACH ROW
WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = ''
BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on balance_rebuild_intents'); END;`),
      ],
    },
    {
      toVersion: 40,
      steps: [
        createTable({
          name: 'people',
          columns: [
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
          ],
        }),
        createTable({
          name: 'person_accounts',
          columns: [
            { name: 'person_id', type: 'string', isIndexed: true },
            { name: 'account_id', type: 'string', isIndexed: true },
            { name: 'created_at', type: 'number', isIndexed: true },
            { name: 'updated_at', type: 'number' },
            { name: 'deleted_at', type: 'number', isOptional: true, isIndexed: true },
            { name: 'workplace_id', type: 'string', isIndexed: true },
          ],
        }),
        createTable({
          name: 'open_items',
          columns: [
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
          ],
        }),
        createTable({
          name: 'settlement_allocations',
          columns: [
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
        }),
        addColumns({
          table: 'balance_rebuild_intents',
          columns: [{ name: 'people_settlement_journal_date', type: 'number', isOptional: true }],
        }),
        unsafeExecuteSql(`
CREATE TRIGGER IF NOT EXISTS trg_people_workplace_id_check BEFORE INSERT ON people FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on people'); END;
CREATE TRIGGER IF NOT EXISTS trg_person_accounts_workplace_id_check BEFORE INSERT ON person_accounts FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on person_accounts'); END;
CREATE TRIGGER IF NOT EXISTS trg_open_items_workplace_id_check BEFORE INSERT ON open_items FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on open_items'); END;
CREATE TRIGGER IF NOT EXISTS trg_settlement_allocations_workplace_id_check BEFORE INSERT ON settlement_allocations FOR EACH ROW WHEN NEW.workplace_id IS NULL OR NEW.workplace_id = '' BEGIN SELECT RAISE(ABORT, 'Workplace ID cannot be empty on settlement_allocations'); END;
CREATE UNIQUE INDEX IF NOT EXISTS person_accounts_active_wp_account ON person_accounts (workplace_id, account_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS open_items_active_wp_journal_account ON open_items (workplace_id, originating_journal_id, account_id) WHERE deleted_at IS NULL;
`),
      ],
    },
    {
      toVersion: 41,
      steps: [
        createTable({ name: 'workplace_sync_states', columns: workplaceSyncStatesColumns }),
        createTable({ name: 'sync_outbox_actions', columns: syncOutboxActionsColumns }),
        createTable({ name: 'sync_entity_revisions', columns: syncEntityRevisionsColumns }),
        unsafeExecuteSql(workplaceSyncStatesSql),
        unsafeExecuteSql(syncOutboxActionsSql),
        unsafeExecuteSql(syncEntityRevisionsSql),
      ],
    },
    {
      toVersion: 42,
      steps: [
        createTable({ name: 'workplace_settings', columns: workplaceSettingsColumns }),
        unsafeExecuteSql(workplaceSettingsSql),
      ],
    },
    {
      toVersion: 43,
      steps: [
        createTable({ name: 'sync_conflicts', columns: syncConflictsColumns }),
        unsafeExecuteSql(syncConflictsSql),
      ],
    },
    {
      toVersion: 44,
      steps: [
        addColumns({
          table: 'workplace_sync_states',
          columns: [
            { name: 'cloud_deletion_requested_at', type: 'number', isOptional: true },
            { name: 'cloud_deletion_expires_at', type: 'number', isOptional: true },
          ],
        }),
      ],
    },
    {
      toVersion: 45,
      steps: [
        unsafeExecuteSql(`
          UPDATE budgets
          SET interval_type = 'MONTHLY'
          WHERE interval_type IS NULL OR TRIM(interval_type) = '';

          UPDATE budgets
          SET interval_n = 1
          WHERE interval_n IS NULL OR interval_n <= 0;
        `),
      ],
    },
  ],
});
