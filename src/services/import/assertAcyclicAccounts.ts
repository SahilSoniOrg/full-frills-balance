type ParentLink = { id: string; parentAccountId?: string | null };

/** Each parent chain only needs checking up to the first already validated ancestor. */
export function assertAcyclicAccounts(
  byId: ReadonlyMap<string, ParentLink>,
  source: 'Import' | 'Sync snapshot',
): void {
  const checked = new Set<string>();
  for (const account of byId.values()) {
    if (checked.has(account.id) || !account.parentAccountId) continue;
    const path = new Set<string>();
    let current: ParentLink | undefined = account;
    while (current?.parentAccountId && !checked.has(current.id)) {
      if (path.has(current.id)) {
        throw new Error(
          `${source} validation failed: account hierarchy contains a cycle involving "${current.id}"`,
        );
      }
      path.add(current.id);
      current = byId.get(current.parentAccountId);
    }
    for (const id of path) checked.add(id);
  }
}
