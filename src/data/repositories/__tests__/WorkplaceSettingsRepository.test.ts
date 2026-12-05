import { database } from '@/src/data/database/Database';
import AuditLog from '@/src/data/models/AuditLog';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { syncOutboxRepository } from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSettingsRepository } from '@/src/data/repositories/WorkplaceSettingsRepository';
import { storage } from '@/src/data/storage/storage';
import { mergeAccounts } from '@/src/services/accounts/accountMergeCommands';
import { preferences } from '@/src/services/preferences';
import { workplacePreferencesStorageKey } from '@/src/services/preferences/workplaceTypes';
import { formatSyncAggregateKey } from '@/src/services/sync/outboxContracts';
import { extractWorkplaceSettingsAccountDependencies } from '@/src/services/sync/workplaceSettingsSyncPayload';
import { transactionCaptureService } from '@/src/services/transaction-intelligence/transactionCaptureService';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountType } from '@/src/types/enums';
import { asAccountId, asWorkplaceId } from '@/src/types/ids';

const WP = asWorkplaceId('11111111-1111-4111-8111-111111111111');

describe('WorkplaceSettingsRepository', () => {
  beforeEach(async () => {
    await resetDatabase();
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

    // Canonical SQLite row persisted
    const row = await workplaceSettingsRepository.findRow(WP);
    expect(row).not.toBeNull();
    expect(JSON.parse(row!.settingsJson)).toMatchObject({
      safeToSpendDays: 60,
      autoSettlePeopleBalances: true,
      openCaptureMerchants: ['swiggy'],
    });

    // Outbox action enqueued atomically with conflict key workplace_settings:<workplaceId>
    const actions = await syncOutboxRepository.listActions(WP);
    expect(actions).toHaveLength(1);
    expect(actions[0].kind).toBe('workplace_settings.update');
    expect(actions[0].primaryAggregateKey).toBe(formatSyncAggregateKey('workplace_settings', WP));
    expect(actions[0].dependencies).toEqual([]);
    expect(actions[0].auditEvents).toHaveLength(1);
    expect(actions[0].auditEvents[0].entityType).toBe('workplace_settings');
    expect(actions[0].auditEvents[0].entityId).toBe(WP);
    expect(actions[0].auditEvents[0].action).toBe('CREATE');

    const auditLogs = await database.collections.get<AuditLog>('audit_logs').query().fetch();
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].entityType).toBe('workplace_settings');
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
      formatSyncAggregateKey('account', 'acc-bank'),
      formatSyncAggregateKey('account', 'acc-card'),
      formatSyncAggregateKey('account', 'acc-dining'),
      formatSyncAggregateKey('account', 'acc-food'),
      formatSyncAggregateKey('account', 'acc-uncat-exp'),
      formatSyncAggregateKey('account', 'acc-uncat-inc'),
    ]);
  });

  it('orders workplace_settings.update after account.upsert when enabling automatic capture', async () => {
    await accountWriteRepository.create({
      name: 'HDFC Checking',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      workplaceId: WP,
    });

    await transactionCaptureService.setEnabled(WP, true);

    const actions = await syncOutboxRepository.listActions(WP);
    const settingsAction = actions.find(action => action.kind === 'workplace_settings.update');
    const createdCaptureAccountActions = actions.filter(
      action =>
        action.kind === 'account.upsert' &&
        action.primaryAggregateKey.startsWith(`account:capture-${WP}-`),
    );

    expect(createdCaptureAccountActions).toHaveLength(2);
    expect(settingsAction).toBeDefined();
    for (const accountAction of createdCaptureAccountActions) {
      expect(settingsAction!.sequenceNum).toBeGreaterThan(accountAction.sequenceNum);
      expect(settingsAction!.dependencies).toContain(accountAction.primaryAggregateKey);
      expect(settingsAction!.prerequisiteActionIds).toContain(accountAction.actionId);
    }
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
    const mergeAction = actions.find(action => action.kind === 'account.merge');
    const settingsActions = actions.filter(action => action.kind === 'workplace_settings.update');
    const remappedSettingsAction = settingsActions[settingsActions.length - 1];

    expect(mergeAction).toBeDefined();
    expect(remappedSettingsAction.sequenceNum).toBeGreaterThan(mergeAction!.sequenceNum);
    expect(remappedSettingsAction.dependencies).toContain(
      formatSyncAggregateKey('account', target.id),
    );
    expect(remappedSettingsAction.prerequisiteActionIds).toContain(mergeAction!.actionId);
  });

  it('hydrates SQLite rows and backfills legacy MMKV settings once without enqueuing outbox actions', async () => {
    storage.set(
      workplacePreferencesStorageKey(WP),
      JSON.stringify({
        safeToSpendDays: 90,
        dismissedPatternIds: ['pat-1'],
        lastSelectedAccountId: 'acc-local',
      }),
    );

    await workplaceSettingsRepository.hydratePreferencesStore();

    const row = await workplaceSettingsRepository.findRow(WP);
    expect(row).not.toBeNull();
    expect(JSON.parse(row!.settingsJson)).toMatchObject({
      safeToSpendDays: 90,
      dismissedPatternIds: ['pat-1'],
    });
    expect(JSON.parse(row!.settingsJson)).not.toHaveProperty('lastSelectedAccountId');
    expect(await syncOutboxRepository.listActions(WP)).toHaveLength(0);

    // Clear in-memory cache and verify SQLite hydrates back into the store
    preferences.workplace.clear(WP);
    expect(preferences.workplace.getSnapshot(WP).safeToSpendDays).toBe(30);
    await workplaceSettingsRepository.hydratePreferencesStore();
    expect(preferences.workplace.getSnapshot(WP).safeToSpendDays).toBe(90);
    expect(database.get('workplace_settings')).toBeDefined();
  });
});
