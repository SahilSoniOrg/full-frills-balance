import { matcherEligibilityChanged } from '@/src/services/accounts/accountMatcherEligibility';
import { withAccountRecognitionRefreshIf } from '@/src/services/accounts/accountRecognitionRefresh';
import Account from '@/src/data/models/Account';
import { AccountSubtype, AccountType, JournalStatus } from '@/src/types/enums';
import { AccountId, WorkplaceId } from '@/src/types/ids';
import { SerializedAccountMetadataPayload } from '@/src/types/plainDtos';
import { accountQueryRepository, accountWriteRepository } from '@/src/data/repositories/account';
import { getOpeningBalancesAccountInput } from '@/src/data/repositories/account/accountSystemAccountInputs';
import { runAccountingWriteSession } from '@/src/data/repositories/AccountingWriteSession';
import { currencyReadService } from '@/src/services/currency-read-service';
import { analytics } from '@/src/services/analytics';
import { assertWritable } from '@/src/services/accounts/accountReferenceGraph';
import { assertEligibleAccountParents } from '@/src/services/accounts/accountParentEligibility';
import {
  assertParentMatchesChildType,
  journalLegTypesForSignedAmount,
  resolveAccountSubtype,
  shouldPostInitialBalance,
} from '@/src/services/accounts/accountRules';
import { journalPersistenceService } from '@/src/services/journal/JournalPersistenceService';
import { workplaceService } from '@/src/services/WorkplaceService';
import { getAccountIcon } from '@/src/utils/accountIcon';
import { IconName } from '@/src/types/domainIcons';
import { isValidHexColor } from '@/src/design-system/colorMath';
import { roundToPrecision } from '@/src/domain/money/money';

/** Caller-owned fields for creating an account (form / onboarding data only). */
export interface CreateAccountCommandInput {
  name: string;
  accountType: AccountType;
  accountSubtype?: AccountSubtype;
  currencyCode: string;
  description?: string;
  icon?: IconName;
  /** Custom accent color (hex). Empty/omitted = derive from account type. */
  color?: string;
  initialBalance?: number;
  parentAccountId?: AccountId | null;
  workplaceId: WorkplaceId;
  metadata?: Partial<SerializedAccountMetadataPayload>;
}

async function createAccountCore(
  workplaceId: WorkplaceId,
  input: CreateAccountCommandInput,
): Promise<Account> {
  let currencyCode = input.currencyCode;
  if (!currencyCode) {
    currencyCode = await workplaceService.getCurrency(workplaceId);
  }

  if (input.parentAccountId) {
    const [parent] = await assertWritable(workplaceId, [input.parentAccountId], 'Parent account');
    assertParentMatchesChildType(input.accountType, parent);
    await assertEligibleAccountParents(workplaceId, [parent], [input.parentAccountId]);
  }

  if (input.metadata?.payFromAccountId) {
    await assertWritable(
      workplaceId,
      [input.metadata.payFromAccountId],
      'Account metadata pay-from',
    );
  }

  const precision = await currencyReadService.getPrecision(currencyCode);
  const postOpening = shouldPostInitialBalance(input.initialBalance, precision);
  const payload = {
    name: input.name,
    accountType: input.accountType,
    accountSubtype: resolveAccountSubtype(input.accountType, input.accountSubtype),
    currencyCode,
    description: input.description,
    icon: getAccountIcon({
      name: input.name,
      icon: input.icon,
      accountType: input.accountType,
    }),
    color: input.color && isValidHexColor(input.color) ? input.color : undefined,
    orderNum: 0,
    parentAccountId: input.parentAccountId || undefined,
    workplaceId: input.workplaceId,
    metadata: input.metadata,
  };

  const account = await runAccountingWriteSession(async session => {
    const created = await accountWriteRepository.createInSession(session, payload, {
      appendWithinSiblingList: true,
      audit: { initialBalance: input.initialBalance },
    });

    if (postOpening) {
      const openingInput = getOpeningBalancesAccountInput(currencyCode, input.workplaceId);
      const existingOpening = await accountQueryRepository.findByName(
        workplaceId,
        openingInput.name,
      );
      const balancingAccount =
        existingOpening ?? (await accountWriteRepository.createInSession(session, openingInput));
      const roundedAmount = roundToPrecision(Math.abs(input.initialBalance!), precision);
      const { accountTxType, balancingTxType } = journalLegTypesForSignedAmount(
        input.accountType,
        input.initialBalance!,
      );
      const openingJournal = await journalPersistenceService.putInSession(
        session,
        {
          journalDate: Date.now(),
          description: `Initial Balance: ${input.name}`,
          currencyCode,
          status: JournalStatus.POSTED,
          transactions: [
            { accountId: created.id, amount: roundedAmount, transactionType: accountTxType },
            {
              accountId: balancingAccount.id,
              amount: roundedAmount,
              transactionType: balancingTxType,
            },
          ],
        },
        workplaceId,
        {
          eventType: 'journal.opening_balance_created',
          source: 'app',
          undoable: false,
        },
      );
      accountWriteRepository.attachOpeningBalanceInSession(
        session,
        workplaceId,
        created.id,
        openingJournal.journal.id,
        existingOpening ? undefined : balancingAccount.id,
      );
    }

    return created;
  });

  analytics.trackFeatureUsage('account', 'create', {
    account_type: account.accountType,
    currency: account.currencyCode,
  });

  return account;
}

export const createAccount = (...args: Parameters<typeof createAccountCore>) =>
  withAccountRecognitionRefreshIf(
    args[0],
    matcherEligibilityChanged(
      args[1].parentAccountId ? { parentAccountId: args[1].parentAccountId } : {},
    ),
    () => createAccountCore(...args),
  );
