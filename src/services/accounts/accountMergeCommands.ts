import { withAccountRecognitionRefresh } from '@/src/services/accounts/accountRecognitionRefresh';
import Account from '@/src/data/models/Account';
import { AccountType } from '@/src/types/enums';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import {
  runAccountingWriteSession,
  stageWorkplaceSettingsPatch,
} from '@/src/data/repositories/AccountingWriteSession';
import { accountQueryRepository, accountWriteRepository } from '@/src/data/repositories/account';
import { balanceSnapshotRepository } from '@/src/data/repositories/BalanceSnapshotRepository';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import { journalPersistenceRepository } from '@/src/data/repositories/journal/JournalPersistenceRepository';
import { accountMatcherRepository } from '@/src/data/repositories/AccountMatcherRepository';
import { analytics } from '@/src/services/analytics';
import {
  AccountReferenceSiteKey,
  assertNoLiveAccountReferences,
  deleteBlockers,
  referenceSites,
} from '@/src/services/accounts/accountReferenceGraph';
import {
  assertMergeAccountsCompatible,
  assertMergeAccountsHaveSameHierarchyRole,
  assertMergeDoesNotCreateHierarchyCycle,
  dedupeMergeSourceAccountIds,
} from '@/src/services/accounts/accountRules';
import { logger } from '@/src/services/observability/logger';
import { generator } from '@/src/utils/idGenerator';
import { unionSuppressions } from '@/src/types/syncedWorkplacePreferences';
import type { SyncedWorkplaceSettings } from '@/src/data/repositories/syncedWorkplaceSettings';
import { remapCategoryDefaultsForAccountMerge } from '@/src/domain/transaction-intelligence/categoryDefaults';

/**
 * Merge rewrite/destroy paths keyed by Account reference site.
 * Multiple sites may share one path; iteration of `referenceSites` decides
 * which paths are required.
 */
type MergePrepareKind =
  'transactions' | 'plannedPayments' | 'matchers' | 'budgets' | 'accounts' | 'snapshots';

const MERGE_PREPARE_BY_SITE: Partial<Record<AccountReferenceSiteKey, MergePrepareKind>> = {
  'account.parentAccountId': 'accounts',
  'transaction.accountId': 'transactions',
  'budgetScope.accountId': 'budgets',
  'budget.assetAccountIds': 'budgets',
  'accountMetadata.payFromAccountId': 'accounts',
  'plannedPayment.fromAccountId': 'plannedPayments',
  'plannedPayment.toAccountId': 'plannedPayments',
  'balanceSnapshot.accountId': 'snapshots',
  'accountMatcher.accountId': 'matchers',
};

function mergePrepareKindsFromSites(): Set<MergePrepareKind> {
  const kinds = new Set<MergePrepareKind>();
  for (const site of referenceSites()) {
    if (site.mergeBehavior === 'none') continue;
    const kind = MERGE_PREPARE_BY_SITE[site.key];
    if (!kind) {
      throw new Error(
        `Account merge is missing a rewrite preparer for reference site "${site.key}"`,
      );
    }
    kinds.add(kind);
  }
  return kinds;
}

async function validateMergeEligibility(
  workplaceId: WorkplaceId,
  targetAccountId: AccountId,
  sourceAccountIds: AccountId[],
  targetAccount?: Account | null,
  sourceAccounts?: Account[],
): Promise<void> {
  const target = targetAccount ?? (await accountQueryRepository.find(workplaceId, targetAccountId));
  const sources =
    sourceAccounts ?? (await accountQueryRepository.findAllByIds(workplaceId, sourceAccountIds));

  assertMergeAccountsCompatible(
    workplaceId,
    targetAccountId,
    target,
    sources,
    sourceAccountIds.length,
  );
}

/**
 * Merge command: validates eligibility, then asks each owning repository to
 * stage its account-reference changes in one accounting write session. The
 * journal repository checks affected posted journals before any row is written.
 * Reference-site coverage stays driven by the account reference graph.
 */
async function mergeAccountsCore(
  workplaceId: WorkplaceId,
  targetAccountId: AccountId,
  sourceAccountIds: AccountId[],
): Promise<void> {
  const filteredSourceIds = dedupeMergeSourceAccountIds(targetAccountId, sourceAccountIds);
  if (filteredSourceIds.length === 0) {
    return;
  }

  const prepareKinds = mergePrepareKindsFromSites();
  const correlationId = generator();
  let targetAccountType: AccountType = AccountType.ASSET;

  await runAccountingWriteSession(async session => {
    const [currentTarget, sourceAccounts] = await Promise.all([
      accountQueryRepository.find(workplaceId, targetAccountId),
      accountQueryRepository.findAllByIds(workplaceId, filteredSourceIds),
    ]);
    targetAccountType = currentTarget?.accountType ?? AccountType.ASSET;
    const allAccounts = await accountQueryRepository.findAll(workplaceId);
    await validateMergeEligibility(
      workplaceId,
      targetAccountId,
      filteredSourceIds,
      currentTarget,
      sourceAccounts,
    );
    for (const accountId of [...filteredSourceIds, targetAccountId]) {
      const blockers = await deleteBlockers(workplaceId, accountId);
      if (blockers.some(blocker => blocker.code === 'people')) {
        throw new Error(
          'Cannot merge accounts linked to People. Unlink the account and resolve its open items first.',
        );
      }
    }
    assertMergeAccountsHaveSameHierarchyRole(targetAccountId, filteredSourceIds, allAccounts);
    assertMergeDoesNotCreateHierarchyCycle(targetAccountId, filteredSourceIds, allAccounts);

    const writes: Promise<void>[] = [];
    if (prepareKinds.has('transactions')) {
      writes.push(
        journalPersistenceRepository.retargetAccountsForMergeInSession(
          session,
          workplaceId,
          filteredSourceIds,
          targetAccountId,
          correlationId,
        ),
      );
    }
    if (prepareKinds.has('plannedPayments')) {
      writes.push(
        plannedPaymentRepository.mergeAccountsInSession(
          session,
          workplaceId,
          filteredSourceIds,
          targetAccountId,
          correlationId,
        ),
      );
    }
    if (prepareKinds.has('matchers')) {
      writes.push(
        accountMatcherRepository.mergeAccountsInSession(
          session,
          workplaceId,
          filteredSourceIds,
          targetAccountId,
          correlationId,
        ),
      );
    }
    if (prepareKinds.has('budgets')) {
      writes.push(
        budgetRepository.mergeAccountsInSession(
          session,
          workplaceId,
          filteredSourceIds,
          targetAccountId,
          correlationId,
        ),
      );
    }
    if (prepareKinds.has('accounts')) {
      writes.push(
        accountWriteRepository.mergeInSession(
          session,
          workplaceId,
          filteredSourceIds,
          targetAccountId,
          correlationId,
        ),
      );
    }
    if (prepareKinds.has('snapshots')) {
      writes.push(
        balanceSnapshotRepository.deleteForAccountMergeInSession(session, workplaceId, [
          ...filteredSourceIds,
          targetAccountId,
        ]),
      );
    }
    await Promise.all(writes);

    const sourceIds = new Set(filteredSourceIds);
    stageWorkplaceSettingsPatch(session, workplaceId, current => {
      const patch: Partial<SyncedWorkplaceSettings> = {};
      let changed = false;

      const currentSuppressions = current.accountMatcherSuppressions ?? [];
      if (currentSuppressions.some(item => sourceIds.has(item.accountId))) {
        const remapped = unionSuppressions(
          currentSuppressions.map(item =>
            sourceIds.has(item.accountId) ? { ...item, accountId: targetAccountId } : item,
          ),
        );
        if (JSON.stringify(remapped) !== JSON.stringify(currentSuppressions)) {
          patch.accountMatcherSuppressions = remapped;
          changed = true;
        }
      }

      const capture = current.automaticTransactionCapture;
      if (capture) {
        const remappedRoles = Object.fromEntries(
          Object.entries(capture.uncategorizedAccountIds).map(([role, accountId]) => [
            role,
            sourceIds.has(accountId) ? targetAccountId : accountId,
          ]),
        );
        if (JSON.stringify(remappedRoles) !== JSON.stringify(capture.uncategorizedAccountIds)) {
          patch.automaticTransactionCapture = {
            ...capture,
            uncategorizedAccountIds: remappedRoles,
          };
          changed = true;
        }
      }

      if (current.captureCategoryDefaults?.length) {
        const remappedDefaults = remapCategoryDefaultsForAccountMerge(
          current.captureCategoryDefaults,
          sourceIds,
          targetAccountId,
        );
        if (JSON.stringify(remappedDefaults) !== JSON.stringify(current.captureCategoryDefaults)) {
          patch.captureCategoryDefaults = remappedDefaults;
          changed = true;
        }
      }

      return changed ? patch : null;
    });
  });

  try {
    await assertNoLiveAccountReferences(workplaceId, filteredSourceIds);
  } catch (error) {
    logger.error('[AccountMergeCommand] Post-merge reference invariant failed', error, {
      workplaceId,
      targetAccountId,
      sourceAccountIds: filteredSourceIds,
    });
  }

  analytics.trackFeatureUsage('account', 'merge', {
    source_count: filteredSourceIds.length,
    account_type: targetAccountType,
  });
}

export const mergeAccounts = (...args: Parameters<typeof mergeAccountsCore>) =>
  withAccountRecognitionRefresh(args[0], () => mergeAccountsCore(...args));
