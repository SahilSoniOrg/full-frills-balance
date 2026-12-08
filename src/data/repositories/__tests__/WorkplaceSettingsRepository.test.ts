import { database } from '@/src/data/database/Database';
import Account from '@/src/data/models/Account';
import AuditLog from '@/src/data/models/AuditLog';
import { accountWriteRepository } from '@/src/data/repositories/account';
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
import { transactionCaptureService } from '@/src/services/transaction-intelligence/transactionCaptureService';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountType } from '@/src/types/enums';
import { asWorkplaceId } from '@/src/types/ids';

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
    preferences.workplace.clear();
  });

  afterEach(() => {
    preferences.workplace.clear();
  });

  it('commits workplace_settings and audit logs atomically and projects to cache', async () => {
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

    const auditLogs = (
      await database.collections.get<AuditLog>('audit_logs').query().fetch()
    ).filter(log => log.entityType === 'workplace_settings');
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].entityId).toBe(WP);
    expect(auditLogs[0].action).toBe('CREATE');
  });

  it('skips redundant audit writes on no-op patches', async () => {
    await workplaceSettingsRepository.patch(WP, { safeToSpendDays: 90 });
    await workplaceSettingsRepository.patch(WP, { safeToSpendDays: 90 });

    const auditLogs = (
      await database.collections.get<AuditLog>('audit_logs').query().fetch()
    ).filter(log => log.entityType === 'workplace_settings');
    expect(auditLogs).toHaveLength(1);
  });

  it('persists workplace_settings with newly created capture accounts in one atomic session', async () => {
    await accountWriteRepository.create({
      name: 'HDFC Checking',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      workplaceId: WP,
    });

    await transactionCaptureService.setEnabled(WP, true);

    const accounts = await database.collections.get<Account>('accounts').query().fetch();
    const captureAccounts = accounts.filter(account => account.id.startsWith(`capture-${WP}-`));
    expect(captureAccounts).toHaveLength(2);

    const persisted = await workplaceSettingsRepository.get(WP);
    expect(persisted.automaticTransactionCapture?.enabled).toBe(true);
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
