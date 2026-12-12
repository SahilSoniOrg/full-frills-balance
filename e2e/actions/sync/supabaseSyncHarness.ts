import { E2E_DEFAULT_SEED_USER_NAME } from '@/src/testing/e2eConstants';
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SyncEnvConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

export function getLocalSupabaseSyncEnv(): SyncEnvConfig | null {
  const url = process.env.E2E_SUPABASE_URL?.trim();
  const anonKey = process.env.E2E_SUPABASE_ANON_KEY?.trim();
  const serviceRoleKey = process.env.E2E_SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !anonKey || !serviceRoleKey) return null;
  const api = new URL(url);
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname) ||
    api.origin !== url.replace(/\/$/, '')
  ) {
    throw new Error('Detox sync tests require a loopback Supabase origin');
  }
  return { url, anonKey, serviceRoleKey };
}

export interface DeviceBSeedWorkplaceOptions {
  name?: string;
  currencyCode?: string;
  accountName?: string;
  expenseCategoryName?: string;
  journalDescription?: string;
  amount?: number;
}

export interface SeededCloudWorkplace {
  workplaceId: string;
  accountId: string;
  expenseAccountId: string;
  journalId: string;
  workplaceRevision: number;
  accountRevision: number;
  checkpoint: number;
}

export interface CloudWorkplaceListItem {
  workplaceId: string;
  name: string;
  icon: string;
  defaultCurrencyCode: string;
  lifecycleStatus: 'active' | 'deletion_pending';
  deletionExpiresAt?: number;
  updatedAt: number;
}

export interface CloudSnapshotRecord {
  recordKey: string;
  revision: number;
  serverSeq: number;
  deleted: boolean;
  payload: Record<string, unknown> | null;
}

export class SyncTestContext {
  readonly email: string;
  readonly password: string;
  readonly userId: string;
  readonly deviceBId: string;
  private readonly env: SyncEnvConfig;
  private readonly admin: SupabaseClient;
  private readonly deviceB: SupabaseClient;

  private constructor(params: {
    env: SyncEnvConfig;
    admin: SupabaseClient;
    deviceB: SupabaseClient;
    email: string;
    password: string;
    userId: string;
    deviceBId: string;
  }) {
    this.env = params.env;
    this.admin = params.admin;
    this.deviceB = params.deviceB;
    this.email = params.email;
    this.password = params.password;
    this.userId = params.userId;
    this.deviceBId = params.deviceBId;
  }

  static async create(
    env: SyncEnvConfig,
    label = 'detox-sync',
    displayName = E2E_DEFAULT_SEED_USER_NAME,
  ): Promise<SyncTestContext> {
    const admin = createClient(env.url, env.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const email = `${label}-${randomUUID()}@example.com`;
    const password = `Sync-${randomUUID().slice(0, 8)}-aA1!`;

    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });
    if (created.error || !created.data.user) {
      throw new Error(`Failed to create synthetic sync user: ${created.error?.message}`);
    }

    const deviceB = createClient(env.url, env.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signedIn = await deviceB.auth.signInWithPassword({ email, password });
    if (signedIn.error) {
      await admin.auth.admin.deleteUser(created.data.user.id);
      throw new Error(`Device B sign-in failed: ${signedIn.error.message}`);
    }

    const enroll = await deviceB.rpc('enroll_device', {
      p_installation_key: randomUUID(),
      p_platform: 'web',
      p_device_name: 'Detox Device B',
    });
    if (enroll.error || !enroll.data?.deviceId) {
      await admin.auth.admin.deleteUser(created.data.user.id);
      throw new Error(`Device B enroll failed: ${enroll.error?.message}`);
    }

    return new SyncTestContext({
      env,
      admin,
      deviceB,
      email,
      password,
      userId: created.data.user.id,
      deviceBId: String(enroll.data.deviceId),
    });
  }

  async cleanup(): Promise<void> {
    const { error } = await this.admin.auth.admin.deleteUser(this.userId);
    if (error && !error.message.toLowerCase().includes('not found')) {
      throw new Error(`Failed to delete synthetic sync user ${this.userId}: ${error.message}`);
    }
  }

  async cloudName(): Promise<string | undefined> {
    const { data, error } = await this.admin.auth.admin.getUserById(this.userId);
    if (error) throw error;
    return data.user.user_metadata.display_name;
  }

  async listCloudWorkplaces(): Promise<CloudWorkplaceListItem[]> {
    const { data, error } = await this.deviceB.rpc('list_cloud_workplaces', {
      p_origin_device_id: this.deviceBId,
    });
    if (error) throw new Error(`list_cloud_workplaces failed: ${error.message}`);
    return (data?.workplaces ?? []) as CloudWorkplaceListItem[];
  }

  async getSnapshot(workplaceId: string): Promise<{
    checkpoint: number;
    records: CloudSnapshotRecord[];
  }> {
    const { data, error } = await this.deviceB.rpc('get_workplace_snapshot', {
      p_workplace_id: workplaceId,
      p_origin_device_id: this.deviceBId,
    });
    if (error) throw new Error(`get_workplace_snapshot failed: ${error.message}`);
    return {
      checkpoint: Number(data.checkpoint),
      records: (data.records ?? []) as CloudSnapshotRecord[],
    };
  }

  async pullChanges(
    workplaceId: string,
    afterSeq = 0,
  ): Promise<{ checkpoint: number; records: CloudSnapshotRecord[] }> {
    const { data, error } = await this.deviceB.rpc('pull_workplace_changes', {
      p_workplace_id: workplaceId,
      p_origin_device_id: this.deviceBId,
      p_after_seq: afterSeq,
      p_limit: 100,
    });
    if (error) throw new Error(`pull_workplace_changes failed: ${error.message}`);
    return {
      checkpoint: Number(data.checkpoint),
      records: (data.records ?? []) as CloudSnapshotRecord[],
    };
  }

  async seedCloudWorkplace(
    options: DeviceBSeedWorkplaceOptions = {},
  ): Promise<SeededCloudWorkplace> {
    const now = Date.now();
    const workplaceId = randomUUID();
    const accountId = randomUUID();
    const expenseAccountId = randomUUID();
    const journalId = randomUUID();
    const txAssetId = randomUUID();
    const txExpenseId = randomUUID();

    const name = options.name ?? 'QA Cloud Books';
    const currencyCode = options.currencyCode ?? 'INR';
    const accountName = options.accountName ?? 'Cloud Checking';
    const expenseCategoryName = options.expenseCategoryName ?? 'Cloud Dining';
    const journalDescription = options.journalDescription ?? 'Cloud Coffee';
    const amount = options.amount ?? 250;

    const publishRecords = [
      {
        recordKey: `workplace:${workplaceId}`,
        payload: {
          id: workplaceId,
          name,
          icon: 'briefcase',
          defaultCurrencyCode: currencyCode,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        recordKey: `workplace_settings:${workplaceId}`,
        payload: {
          workplaceId,
          autoSettlePeopleBalances: false,
          automaticTransactionCapture: null,
          openCaptureMerchants: [],
          captureDescriptionDefaults: {},
          captureCategoryDefaults: {},
          dismissedPatternIds: [],
          accountMatcherSuppressions: [],
          safeToSpendDays: 30,
        },
      },
      {
        recordKey: `account:${accountId}`,
        payload: {
          id: accountId,
          workplaceId,
          name: accountName,
          accountType: 'ASSET',
          accountSubtype: null,
          currencyCode,
          parentAccountId: null,
          description: null,
          icon: 'wallet',
          color: null,
          orderNum: 1,
          reconciledAt: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          metadata: null,
        },
      },
      {
        recordKey: `account:${expenseAccountId}`,
        payload: {
          id: expenseAccountId,
          workplaceId,
          name: expenseCategoryName,
          accountType: 'EXPENSE',
          accountSubtype: null,
          currencyCode,
          parentAccountId: null,
          description: null,
          icon: 'tag',
          color: null,
          orderNum: 2,
          reconciledAt: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          metadata: null,
        },
      },
      {
        recordKey: `journal:${journalId}`,
        payload: {
          id: journalId,
          workplaceId,
          journalDate: now,
          description: journalDescription,
          notes: null,
          currencyCode,
          status: 'POSTED',
          originalJournalId: null,
          reversingJournalId: null,
          plannedPaymentId: null,
          totalAmount: amount,
          transactionCount: 2,
          displayType: 'EXPENSE',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          metadata: null,
          transactions: [
            {
              id: txExpenseId,
              accountId: expenseAccountId,
              amount,
              transactionType: 'DEBIT',
              currencyCode,
              transactionDate: now,
              notes: null,
              exchangeRate: null,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
            },
            {
              id: txAssetId,
              accountId,
              amount,
              transactionType: 'CREDIT',
              currencyCode,
              transactionDate: now,
              notes: null,
              exchangeRate: null,
              createdAt: now,
              updatedAt: now,
              deletedAt: null,
            },
          ],
        },
      },
    ];

    const { data, error } = await this.deviceB.rpc('publish_workplace', {
      p_workplace_id: workplaceId,
      p_origin_device_id: this.deviceBId,
      p_attempt_id: randomUUID(),
      p_expected_record_keys: publishRecords.map(record => record.recordKey),
      p_records: publishRecords,
    });

    if (error) throw new Error(`publish_workplace failed: ${error.message}`);
    return {
      workplaceId,
      accountId,
      expenseAccountId,
      journalId,
      workplaceRevision: 1,
      accountRevision: 1,
      checkpoint: Number(data.currentCheckpoint ?? 1),
    };
  }

  async createAccountFromDeviceB(params: {
    workplaceId: string;
    accountName: string;
    currencyCode: string;
  }): Promise<string> {
    const accountId = randomUUID();
    const now = Date.now();
    const { data, error } = await this.deviceB.rpc('push_workplace_actions', {
      p_workplace_id: params.workplaceId,
      p_origin_device_id: this.deviceBId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now,
          writes: [
            {
              recordKey: `account:${accountId}`,
              baseRevision: null,
              deleted: false,
              payload: {
                id: accountId,
                workplaceId: params.workplaceId,
                name: params.accountName,
                accountType: 'ASSET',
                accountSubtype: null,
                currencyCode: params.currencyCode,
                parentAccountId: null,
                description: null,
                icon: 'wallet',
                color: null,
                orderNum: 10,
                reconciledAt: null,
                archivedAt: null,
                createdAt: now,
                updatedAt: now,
                deletedAt: null,
                metadata: null,
              },
            },
          ],
        },
      ],
    });
    if (error) throw new Error(`push_workplace_actions (createAccount) failed: ${error.message}`);
    const status = data?.results?.[0]?.status;
    if (status !== 'applied') {
      throw new Error(`Expected applied status creating account on Device B, got ${status}`);
    }
    return accountId;
  }

  async updateWorkplaceNameFromDeviceB(params: {
    workplaceId: string;
    newName: string;
    baseRevision: number;
    existingPayload: Record<string, unknown>;
  }): Promise<void> {
    const now = Date.now();
    const { data, error } = await this.deviceB.rpc('push_workplace_actions', {
      p_workplace_id: params.workplaceId,
      p_origin_device_id: this.deviceBId,
      p_actions: [
        {
          actionId: randomUUID(),
          clientEditedAt: now,
          writes: [
            {
              recordKey: `workplace:${params.workplaceId}`,
              baseRevision: params.baseRevision,
              deleted: false,
              payload: {
                ...params.existingPayload,
                name: params.newName,
                updatedAt: now,
              },
            },
          ],
        },
      ],
    });
    if (error)
      throw new Error(`push_workplace_actions (updateWorkplaceName) failed: ${error.message}`);
    const status = data?.results?.[0]?.status;
    if (status !== 'applied') {
      throw new Error(`Expected applied status updating workplace on Device B, got ${status}`);
    }
  }

  async requestDeletion(workplaceId: string): Promise<void> {
    const { error } = await this.deviceB.rpc('request_workplace_deletion', {
      p_workplace_id: workplaceId,
      p_origin_device_id: this.deviceBId,
    });
    if (error) throw new Error(`request_workplace_deletion failed: ${error.message}`);
  }

  async restoreWorkplace(workplaceId: string): Promise<void> {
    const { error } = await this.deviceB.rpc('restore_workplace', {
      p_workplace_id: workplaceId,
      p_origin_device_id: this.deviceBId,
    });
    if (error) throw new Error(`restore_workplace failed: ${error.message}`);
  }

  async resolveRecoveryDeepLink(email = this.email): Promise<string> {
    const { data, error } = await this.admin.auth.admin.generateLink({
      type: 'recovery',
      email,
      options: {
        redirectTo: 'fullfrillsbalance://reset-password',
      },
    });
    if (error || !data?.properties?.action_link) {
      throw new Error(`generateLink failed: ${error?.message ?? 'missing action_link'}`);
    }

    const response = await fetch(data.properties.action_link, { redirect: 'manual' });
    const location = response.headers.get('location');
    if (!location || !location.startsWith('fullfrillsbalance://reset-password')) {
      throw new Error(
        `Expected recovery redirect to fullfrillsbalance://reset-password, got ${response.status} ${location}`,
      );
    }
    return location;
  }

  async verifyPasswordWorks(newPassword: string): Promise<void> {
    const checkClient = createClient(this.env.url, this.env.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await checkClient.auth.signInWithPassword({
      email: this.email,
      password: newPassword,
    });
    if (error) {
      throw new Error(`Password check failed: ${error.message}`);
    }
  }
}
