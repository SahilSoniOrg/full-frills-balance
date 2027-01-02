/** Read-only projection of Watermelon raw rows on adapters without SQL. */
export interface BalanceRow {
  readonly id: string;
  readonly account_id: string;
  readonly transaction_date: number;
  readonly created_at: number;
  readonly running_balance?: number | null;
}

/** Match the native balance cursor, including simultaneous imported transactions. */
export function isLaterBalanceRow(row: BalanceRow, previous: BalanceRow): boolean {
  if (row.transaction_date !== previous.transaction_date)
    return row.transaction_date > previous.transaction_date;
  if (row.created_at !== previous.created_at) return row.created_at > previous.created_at;
  return row.id > previous.id;
}
