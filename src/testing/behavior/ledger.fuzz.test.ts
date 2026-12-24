import { accountingRebuildService } from '@/src/services/AccountingRebuildService';
import { database } from '@/src/data/database/Database';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { deleteAccount } from '@/src/services/accounts/accountDeleteCommands';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import {
  scanForNullAccountTransactions,
  verifyAccountBalance,
} from '@/src/services/integrity/integrityVerification';
import { journalService } from '@/src/services/journal/journalDomainService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import {
  balancedUsdExpenseTransactions,
  resetJournalIntegrationWorkplace,
} from '@/src/testing/journalFixtures';
import { AccountType, TransactionType } from '@/src/types/enums';
import type { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { explore, fuzzStateMachine } from './explore';
import { withLeakGuard } from './leakGuard';

type LedgerEntry = {
  id: JournalId;
  cents: number;
  kind: 'expense' | 'income';
  deleted: boolean;
};

type LedgerModel = {
  workplace: WorkplaceId;
  cashAccountId: AccountId;
  expenseAccountId: AccountId;
  incomeAccountId: AccountId;
  deletedTempAccountId: AccountId;
  entries: LedgerEntry[];
  nextTimestamp: number;
};

type LedgerAction =
  | { type: 'rebuild' }
  | { type: 'postExpense'; cents: number }
  | { type: 'postIncome'; cents: number }
  | { type: 'update'; index: number; cents: number }
  | { type: 'delete'; index: number }
  | { type: 'recover'; index: number }
  | { type: 'rejectUnbalanced'; cents: number }
  | { type: 'rejectDeletedAccountPost'; cents: number }
  | { type: 'rejectBlockedAccountDelete' };

const tableCounts = () =>
  Promise.all(
    ['journals', 'transactions', 'audit_logs', 'accounts'].map(table =>
      database.collections.get(table).query().fetchCount(),
    ),
  );

describe('Ledger functional & invariant fuzzing', () => {
  it('keeps cash and expense balances consistent across posts, rejections and deletions', async () => {
    const { cashAccountId, expenseAccountId } = await resetJournalIntegrationWorkplace();
    const workplace = 'wp-1' as WorkplaceId;
    const active: { id: JournalId; cents: number }[] = [];

    await explore(
      (pick, step) => {
        const kind =
          (['post', 'reject', 'delete'] as const)[step] ??
          pick(['post', 'post', 'reject', 'delete'] as const);
        return {
          kind: kind === 'delete' && !active.length ? 'post' : kind,
          index: active.length ? pick([0, active.length - 1, Math.floor(active.length / 2)]) : 0,
          cents: pick([1, 10, 99, 100, 101, 12345, 999999]),
          date: 1700000000000 + step,
        };
      },
      async ({ kind, index, cents, date }) => {
        if (kind === 'delete') {
          await journalService.deleteJournal(active[index].id, workplace);
          active.splice(index, 1);
        } else {
          const transactions = balancedUsdExpenseTransactions(
            cashAccountId,
            expenseAccountId,
            cents / 100,
          );
          const create = () =>
            journalService.createJournal(
              { journalDate: date, currencyCode: 'USD', transactions },
              workplace,
            );
          if (kind === 'reject') {
            const before = await tableCounts();
            transactions[0].amount += 1;
            await expect(create()).rejects.toThrow(/debits and credits differ/);
            expect(await tableCounts()).toEqual(before);
          } else {
            const journal = await create();
            active.push({ id: journal.id as JournalId, cents });
          }
        }
        await rebuildQueueService.flush();
        const expected = active.reduce((sum, entry) => sum + entry.cents, 0);
        for (const [id, total] of [
          [cashAccountId, -expected],
          [expenseAccountId, expected],
        ] as const) {
          const result = await balanceReadService.getAccountBalance(id as AccountId, workplace);
          expect(result.balance).toBeCloseTo(total / 100, 4);
        }
      },
    );
  }, 60000);

  it('maintains double-entry consistency across updates, recoveries, and account delete protections', async () => {
    await withLeakGuard(
      async () => {
        await fuzzStateMachine<LedgerModel, LedgerAction>({
          initialModel: async () => {
            const { cashAccountId, expenseAccountId, incomeAccountId } =
              await resetJournalIntegrationWorkplace();
            const workplace = 'wp-1' as WorkplaceId;
            const temp = await accountWriteRepository.create({
              name: 'Disposable Expense',
              accountType: AccountType.EXPENSE,
              currencyCode: 'USD',
              workplaceId: workplace,
            });
            await deleteAccount(temp.id, workplace);
            return {
              workplace,
              cashAccountId,
              expenseAccountId,
              incomeAccountId,
              deletedTempAccountId: temp.id,
              entries: [],
              nextTimestamp: 1700000000000,
            };
          },
          boundaryActions: [
            { type: 'postIncome', cents: 50000 },
            { type: 'postExpense', cents: 1 },
            { type: 'rebuild' },
            { type: 'rejectUnbalanced', cents: 250 },
            { type: 'rejectDeletedAccountPost', cents: 500 },
            { type: 'rejectBlockedAccountDelete' },
          ],
          actions: [
            {
              name: 'rebuild',
              generate: () => ({ type: 'rebuild' }),
              run: async model => {
                await rebuildQueueService.flush();
                for (const account of [
                  model.cashAccountId,
                  model.expenseAccountId,
                  model.incomeAccountId,
                ]) {
                  await accountingRebuildService.rebuildAccountBalances(model.workplace, account);
                }
              },
            },
            {
              name: 'postExpense',
              generate: rng => ({
                type: 'postExpense',
                cents: rng.pick([1, 50, 99, 100, 4321, 125000] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'postExpense') return;
                const journal = await journalService.createJournal(
                  {
                    journalDate: model.nextTimestamp++,
                    currencyCode: 'USD',
                    transactions: balancedUsdExpenseTransactions(
                      model.cashAccountId,
                      model.expenseAccountId,
                      action.cents / 100,
                    ),
                  },
                  model.workplace,
                );
                model.entries.push({
                  id: journal.id as JournalId,
                  cents: action.cents,
                  kind: 'expense',
                  deleted: false,
                });
              },
            },
            {
              name: 'postIncome',
              generate: rng => ({
                type: 'postIncome',
                cents: rng.pick([100, 2500, 50000, 199999] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'postIncome') return;
                const journal = await journalService.createJournal(
                  {
                    journalDate: model.nextTimestamp++,
                    currencyCode: 'USD',
                    transactions: [
                      {
                        accountId: model.cashAccountId,
                        amount: action.cents / 100,
                        transactionType: TransactionType.DEBIT,
                      },
                      {
                        accountId: model.incomeAccountId,
                        amount: action.cents / 100,
                        transactionType: TransactionType.CREDIT,
                      },
                    ],
                  },
                  model.workplace,
                );
                model.entries.push({
                  id: journal.id as JournalId,
                  cents: action.cents,
                  kind: 'income',
                  deleted: false,
                });
              },
            },
            {
              name: 'update',
              canRun: model => model.entries.some(e => !e.deleted),
              generate: (rng, model) => {
                const activeIndices = model.entries
                  .map((e, idx) => (!e.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'update',
                  index: rng.pick(activeIndices as [number, ...number[]]),
                  cents: rng.pick([10, 75, 1000, 8888] as const),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'update') return;
                const entry = model.entries[action.index];
                const transactions =
                  entry.kind === 'expense'
                    ? balancedUsdExpenseTransactions(
                        model.cashAccountId,
                        model.expenseAccountId,
                        action.cents / 100,
                      )
                    : [
                        {
                          accountId: model.cashAccountId,
                          amount: action.cents / 100,
                          transactionType: TransactionType.DEBIT,
                        },
                        {
                          accountId: model.incomeAccountId,
                          amount: action.cents / 100,
                          transactionType: TransactionType.CREDIT,
                        },
                      ];
                await journalService.updateJournal(
                  entry.id,
                  {
                    journalDate: model.nextTimestamp++,
                    currencyCode: 'USD',
                    transactions,
                  },
                  model.workplace,
                );
                entry.cents = action.cents;
              },
            },
            {
              name: 'delete',
              canRun: model => model.entries.some(e => !e.deleted),
              generate: (rng, model) => {
                const activeIndices = model.entries
                  .map((e, idx) => (!e.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'delete',
                  index: rng.pick(activeIndices as [number, ...number[]]),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'delete') return;
                const entry = model.entries[action.index];
                await journalService.deleteJournal(entry.id, model.workplace);
                entry.deleted = true;
              },
            },
            {
              name: 'recover',
              canRun: model => model.entries.some(e => e.deleted),
              generate: (rng, model) => {
                const deletedIndices = model.entries
                  .map((e, idx) => (e.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'recover',
                  index: rng.pick(deletedIndices as [number, ...number[]]),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'recover') return;
                const entry = model.entries[action.index];
                await journalService.recoverJournal(entry.id, model.workplace);
                entry.deleted = false;
              },
            },
            {
              name: 'rejectUnbalanced',
              generate: rng => ({
                type: 'rejectUnbalanced',
                cents: rng.pick([100, 505, 9999] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'rejectUnbalanced') return;
                const before = await tableCounts();
                const tx = balancedUsdExpenseTransactions(
                  model.cashAccountId,
                  model.expenseAccountId,
                  action.cents / 100,
                );
                tx[0].amount += 0.01;
                await expect(
                  journalService.createJournal(
                    {
                      journalDate: model.nextTimestamp++,
                      currencyCode: 'USD',
                      transactions: tx,
                    },
                    model.workplace,
                  ),
                ).rejects.toThrow(/debits and credits differ/);
                expect(await tableCounts()).toEqual(before);
              },
            },
            {
              name: 'rejectDeletedAccountPost',
              generate: rng => ({
                type: 'rejectDeletedAccountPost',
                cents: rng.pick([100, 2500] as const),
              }),
              run: async (model, action) => {
                if (action.type !== 'rejectDeletedAccountPost') return;
                const before = await tableCounts();
                await expect(
                  journalService.createJournal(
                    {
                      journalDate: model.nextTimestamp++,
                      currencyCode: 'USD',
                      transactions: balancedUsdExpenseTransactions(
                        model.cashAccountId,
                        model.deletedTempAccountId,
                        action.cents / 100,
                      ),
                    },
                    model.workplace,
                  ),
                ).rejects.toThrow(/missing or deleted account/i);
                expect(await tableCounts()).toEqual(before);
              },
            },
            {
              name: 'rejectBlockedAccountDelete',
              canRun: model =>
                model.entries.some(entry => entry.kind === 'expense' && !entry.deleted),
              generate: () => ({ type: 'rejectBlockedAccountDelete' }),
              run: async model => {
                const before = await tableCounts();
                await expect(
                  deleteAccount(model.expenseAccountId, model.workplace),
                ).rejects.toThrow(/cannot be deleted/i);
                expect(await tableCounts()).toEqual(before);
              },
            },
          ],
          assertInvariants: async model => {
            await rebuildQueueService.flush();
            await scanForNullAccountTransactions(model.workplace);

            let expenseCents = 0;
            let incomeCents = 0;
            for (const entry of model.entries) {
              if (entry.deleted) continue;
              if (entry.kind === 'expense') expenseCents += entry.cents;
              else incomeCents += entry.cents;
            }
            const cashCents = incomeCents - expenseCents;

            const expectedBalances: readonly [AccountId, number][] = [
              [model.cashAccountId, cashCents / 100],
              [model.expenseAccountId, expenseCents / 100],
              [model.incomeAccountId, incomeCents / 100],
            ];

            for (const [accountId, expected] of expectedBalances) {
              const read = await balanceReadService.getAccountBalance(accountId, model.workplace);
              expect(read.balance).toBeCloseTo(expected, 4);
              const verified = await verifyAccountBalance(accountId, model.workplace);
              expect(verified.matches).toBe(true);
              expect(verified.computedBalance).toBeCloseTo(expected, 4);
            }
          },
          teardown: async () => {
            rebuildQueueService.stop();
          },
        });
      },
      { checkTimers: false },
    );
  }, 90000);
});
