import { database } from '@/src/data/database/Database';
import AuditLog from '@/src/data/models/AuditLog';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { findWorkplaceSettingsRow } from '@/src/data/repositories/workplaceSettingsRow';
import { storage } from '@/src/data/storage/storage';
import { mergeAccounts } from '@/src/services/accounts/accountMergeCommands';
import { preferences } from '@/src/services/preferences';
import {
  LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY,
  workplacePreferencesStorageKey,
} from '@/src/services/preferences/workplaceTypes';
import { formatRecordKey } from '@/src/domain/sync/keys';
import { extractWorkplaceSettingsAccountDependencies } from '@/src/data/repositories/syncedWorkplaceSettings';
import { transactionCaptureService } from '@/src/services/transaction-intelligence/transactionCaptureService';
import { linkWorkplaceToCloud } from '@/src/testing/syncFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';

const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');

describe('WorkplaceSettingsRepository', () => {
  beforeEach(async () => {
    await resetDatabase();
    await workplaceRepository.create({
      id: WP,
      name: 'Books',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
    });
    await linkWorkplaceToCloud(WP);
    preferences.workplace.clear();
  });

  afterEach(() => {
    preferences.workplace.clear();
  });

  it('commits workplace_settings and sync_outbox_actions atomically and projects to cache', async () => {
    const next = await workplaceSettingsRepository.patch(WP, {
      safeToSpendDays: 60,
      autoSettlePeopleBalances: true,
      openCaptureMerchants: ['Swiggy', 'swiggy'],
    });

    expect(next.safeToSpendDays).toBe(60);
    expect(next.autoSettlePeopleBalances).toBe(true);
    expect(next.openCaptureMerchants).toEqual(['swiggy']);

    // Synchronous read cache is immediately updated
    const snapshot = preferences.workplace.getSnapshot(WP);
    expect(snapshot.safeToSpendDays).toBe(60);
    expect(snapshot.autoSettlePeopleBalances).toBe(true);
    expect(snapshot.openCaptureMerchants).toEqual(['swiggy']);

    // Canonical SQLite row persisted on workplaces.settings_json
    const row = await findWorkplaceSettingsRow(WP);
    expect(row).not.toBeNull();
    expect(JSON.parse(row!.settingsJson!)).toMatchObject({
      safeToSpendDays: 60,
      autoSettlePeopleBalances: true,
      openCaptureMerchants: ['swiggy'],
    });

    // Outbox action enqueued atomically with conflict key workplace_settings:<workplaceId>
    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);

    expect(actions[0].writes[0]?.recordKey).toBe(formatRecordKey('workplace_settings', WP));
    expect(actions[0].dependencies).toEqual([]);
    expect(actions[0].auditEvents).toHaveLength(1);
    expect(actions[0].auditEvents[0]?.payload.entityType).toBe('workplace_settings');
    expect(actions[0].auditEvents[0]?.payload.entityId).toBe(WP);
    expect(actions[0].auditEvents[0]?.payload.action).toBe('CREATE');

    const auditLogs = (
      await database.collections.get<AuditLog>('audit_logs').query().fetch()
    ).filter(log => log.entityType === 'workplace_settings');
    expect(auditLogs).toHaveLength(1);
  });

  it('skips redundant outbox actions on no-op patches', async () => {
    await workplaceSettingsRepository.patch(WP, { safeToSpendDays: 90 });
    await workplaceSettingsRepository.patch(WP, { safeToSpendDays: 90 });

    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);
  });

  it('extracts deduplicated account dependencies across capture roles, category defaults, and matcher suppressions', () => {
    const deps = extractWorkplaceSettingsAccountDependencies({
      dismissedPatternIds: [],
      safeToSpendDays: 30,
      automaticTransactionCapture: {
        enabled: true,
        enabledAt: 1000,
        uncategorizedAccountIds: {
          'expense:INR': asAccountId('acc-uncat-exp'),
          'income:INR': asAccountId('acc-uncat-inc'),
        },
      },
      captureCategoryDefaults: [
        {
          merchant: 'swiggy',
          financialAccountId: asAccountId('acc-bank'),
          kind: 'expense',
          currencyCode: 'INR',
          categoryAccountId: asAccountId('acc-food'),
          conflictingCategoryAccountIds: [asAccountId('acc-dining'), asAccountId('acc-food')],
        },
      ],
      accountMatcherSuppressions: [
        {
          accountId: asAccountId('acc-bank'),
          conditionsKey: 'sender:hdfc',
          reason: 'dismissed',
        },
        {
          accountId: asAccountId('acc-card'),
          conditionsKey: 'sender:icici',
          reason: 'forgotten',
        },
      ],
    });

    expect(deps).toEqual([
      formatRecordKey('account', 'acc-bank'),
      formatRecordKey('account', 'acc-card'),
      formatRecordKey('account', 'acc-dining'),
      formatRecordKey('account', 'acc-food'),
      formatRecordKey('account', 'acc-uncat-exp'),
      formatRecordKey('account', 'acc-uncat-inc'),
    ]);
  });

  it('bundles workplace_settings.update with newly created capture accounts in one atomic action', async () => {
    await accountWriteRepository.create({
      name: 'HDFC Checking',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      workplaceId: WP,
    });

    await transactionCaptureService.setEnabled(WP, true);

    const actions = await syncOutboxRepository.listActions(WP);
    const settingsAction = actions.find(action =>
      action.writes.some(write => write.recordKey.startsWith('workplace_settings:')),
    );
    const createdCaptureAccountWrites =
      settingsAction?.writes.filter(write =>
        write.recordKey.startsWith(`account:capture-${WP}-`),
      ) ?? [];

    expect(settingsAction).toBeDefined();
    expect(createdCaptureAccountWrites).toHaveLength(2);
    expect(settingsAction!.dependencies).toEqual([]);
  });

  it('remaps capture roles, category defaults, and matcher suppressions atomically inside account merge', async () => {
    const source = await accountWriteRepository.create({
      name: 'Old Bank',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      workplaceId: WP,
    });
    const target = await accountWriteRepository.create({
      name: 'New Bank',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      workplaceId: WP,
    });
    const food = await accountWriteRepository.create({
      name: 'Food',
      accountType: AccountType.EXPENSE,
      currencyCode: 'INR',
      workplaceId: WP,
    });

    await workplaceSettingsRepository.patch(WP, {
      accountMatcherSuppressions: [
        { accountId: source.id, conditionsKey: 'k1', reason: 'dismissed' },
      ],
      captureCategoryDefaults: [
        {
          merchant: 'swiggy',
          financialAccountId: source.id,
          kind: 'expense',
          currencyCode: 'INR',
          categoryAccountId: food.id,
        },
      ],
    });

    await mergeAccounts(WP, target.id, [source.id]);

    const persisted = await workplaceSettingsRepository.get(WP);
    expect(persisted.accountMatcherSuppressions).toEqual([
      { accountId: target.id, conditionsKey: 'k1', reason: 'dismissed' },
    ]);
    expect(persisted.captureCategoryDefaults?.[0].financialAccountId).toBe(target.id);

    const actions = await syncOutboxRepository.listActions(WP);
    const deletedSource = actions.find(action =>
      action.writes.some(write => {
        return (
          write.recordKey === formatRecordKey('account', source.id) &&
          write.payload != null &&
          'deletedAt' in write.payload &&
          Boolean(write.payload.deletedAt)
        );
      }),
    );
    expect(deletedSource).toBeDefined();
    const settingsWrite = deletedSource?.writes.find(write =>
      write.recordKey.startsWith('workplace_settings:'),
    );
    expect(settingsWrite?.payload).toMatchObject({
      accountMatcherSuppressions: [
        { accountId: target.id, conditionsKey: 'k1', reason: 'dismissed' },
      ],
    });
  });

  it('hydrates SQLite rows, backfills legacy MMKV settings once, and rearms after a legacy restore', async () => {
    storage.set(
      workplacePreferencesStorageKey(WP),
      JSON.stringify({
        safeToSpendDays: 90,
        dismissedPatternIds: ['pat-1'],
        lastSelectedAccountId: 'acc-local',
      }),
    );

    await workplaceSettingsRepository.hydratePreferencesStore();

    const row = await findWorkplaceSettingsRow(WP);
    expect(row).not.toBeNull();
    expect(JSON.parse(row!.settingsJson!)).toMatchObject({
      safeToSpendDays: 90,
      dismissedPatternIds: ['pat-1'],
    });
    expect(JSON.parse(row!.settingsJson!)).not.toHaveProperty('lastSelectedAccountId');
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(0);
    expect(storage.getString(LEGACY_WORKPLACE_SETTINGS_BACKFILL_KEY)).toBe('complete');

    // Clear in-memory cache and verify SQLite hydrates back into the store
    preferences.workplace.clear(WP);
    expect(preferences.workplace.getSnapshot(WP).safeToSpendDays).toBe(30);
    await workplaceSettingsRepository.hydratePreferencesStore();
    expect(preferences.workplace.getSnapshot(WP).safeToSpendDays).toBe(90);

    const restoredWorkplaceId = asWorkplaceId('22222222-2222-4222-8222-222222222222');
    await workplaceRepository.create({
      id: restoredWorkplaceId,
      name: 'Restored books',
      icon: 'briefcase',
      defaultCurrencyCode: 'INR',
    });
    preferences.workplace.replace(restoredWorkplaceId, {
      safeToSpendDays: 60,
      dismissedPatternIds: ['restored-pattern'],
    });
    await workplaceSettingsRepository.hydratePreferencesStore();

    const restoredRow = await findWorkplaceSettingsRow(restoredWorkplaceId);
    expect(JSON.parse(restoredRow!.settingsJson!)).toMatchObject({
      safeToSpendDays: 60,
      dismissedPatternIds: ['restored-pattern'],
    });
  });
});
