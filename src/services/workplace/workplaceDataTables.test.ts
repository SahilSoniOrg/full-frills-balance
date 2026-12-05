import {
  WORKPLACE_DATA_TABLES,
  WORKPLACE_SCOPED_TABLE_NAMES,
} from '@/src/services/workplace/workplaceDataTables';

describe('workplaceDataTables', () => {
  const exportTableNames = WORKPLACE_DATA_TABLES.filter(task => !task.purgeOnly).map(
    ({ table }) => table,
  );

  it('purges every table listed in the registry', () => {
    for (const { table } of WORKPLACE_DATA_TABLES) {
      expect(WORKPLACE_SCOPED_TABLE_NAMES).toContain(table);
    }
  });

  it('purges internal rebuild intents and sync tables without exporting them', () => {
    const purgeOnlyTables = [
      'balance_rebuild_intents',
      'workplace_sync_states',
      'sync_outbox_actions',
      'sync_entity_revisions',
      'sync_conflicts',
      'workplace_settings',
    ];
    for (const table of purgeOnlyTables) {
      expect(WORKPLACE_SCOPED_TABLE_NAMES).toContain(table);
      expect(exportTableNames).not.toContain(table);
    }
    expect(
      WORKPLACE_SCOPED_TABLE_NAMES.filter(table => !purgeOnlyTables.includes(table)).sort(),
    ).toEqual(exportTableNames.sort());
  });
});
