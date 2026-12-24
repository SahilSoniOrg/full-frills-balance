import { database } from '@/src/data/database/Database';
import { accountWriteRepository } from '@/src/data/repositories/account';
import { workplaceRepository } from '@/src/data/repositories/WorkplaceRepository';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { journalService } from '@/src/services/journal/journalDomainService';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import { balancedUsdExpenseTransactions } from '@/src/testing/journalFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountType } from '@/src/types/enums';
import type { AccountId, JournalId, WorkplaceId } from '@/src/types/ids';
import { Q } from '@nozbe/watermelondb';
import { explore } from './explore';

const WORKPLACES = ['wp-a', 'wp-b'] as const;

async function seedWorkplace(id: WorkplaceId) {
  await workplaceRepository.create({
    id,
    name: id,
    icon: 'wallet',
    defaultCurrencyCode: 'USD',
  });
  const cash = await accountWriteRepository.create({
    name: `${id} cash`,
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
    workplaceId: id,
  });
  const expense = await accountWriteRepository.create({
    name: `${id} food`,
    accountType: AccountType.EXPENSE,
    currencyCode: 'USD',
    workplaceId: id,
  });
  return { cashAccountId: cash.id as AccountId, expenseAccountId: expense.id as AccountId };
}

it('keeps each workplace ledger isolated across posts, rejections and deletions', async () => {
  rebuildQueueService.stop();
  await resetDatabase();
  const books = {
    'wp-a': {
      ...(await seedWorkplace('wp-a' as WorkplaceId)),
      active: [] as { id: JournalId; cents: number }[],
    },
    'wp-b': {
      ...(await seedWorkplace('wp-b' as WorkplaceId)),
      active: [] as { id: JournalId; cents: number }[],
    },
  };

  const journalCount = (workplaceId: WorkplaceId) =>
    database.collections.get('journals').query(Q.where('workplace_id', workplaceId)).fetchCount();

  await explore(
    (pick, step) => {
      const workplace = WORKPLACES[step % 2];
      const kind =
        (['post', 'reject', 'delete'] as const)[step % 3] ??
        pick(['post', 'post', 'reject', 'delete'] as const);
      const active = books[workplace].active;
      return {
        workplace,
        kind: kind === 'delete' && !active.length ? 'post' : kind,
        index: active.length ? pick([0, active.length - 1, Math.floor(active.length / 2)]) : 0,
        cents: pick([1, 25, 99, 100, 2500]),
        date: 1_700_000_000_000 + step,
      };
    },
    async ({ workplace, kind, index, cents, date }) => {
      const book = books[workplace];
      const other = workplace === 'wp-a' ? 'wp-b' : 'wp-a';
      const otherCount = await journalCount(other as WorkplaceId);
      const otherExpected = books[other].active.reduce((sum, entry) => sum + entry.cents, 0);

      if (kind === 'delete') {
        await journalService.deleteJournal(book.active[index].id, workplace as WorkplaceId);
        book.active.splice(index, 1);
      } else {
        const transactions = balancedUsdExpenseTransactions(
          book.cashAccountId,
          book.expenseAccountId,
          cents / 100,
        );
        const create = () =>
          journalService.createJournal(
            { journalDate: date, currencyCode: 'USD', transactions },
            workplace as WorkplaceId,
          );
        if (kind === 'reject') {
          transactions[0].amount += 1;
          await expect(create()).rejects.toThrow(/debits and credits differ/);
        } else {
          const journal = await create();
          book.active.push({ id: journal.id as JournalId, cents });
        }
      }

      await rebuildQueueService.flush();
      expect(await journalCount(other as WorkplaceId)).toBe(otherCount);

      for (const id of WORKPLACES) {
        const current = books[id];
        const expected = current.active.reduce((sum, entry) => sum + entry.cents, 0);
        for (const [accountId, total] of [
          [current.cashAccountId, -expected],
          [current.expenseAccountId, expected],
        ] as const) {
          const result = await balanceReadService.getAccountBalance(accountId, id as WorkplaceId);
          expect(result.balance).toBeCloseTo(total / 100, 4);
        }
      }

      const foreign = await balanceReadService.getAccountBalance(
        books[other].cashAccountId,
        other as WorkplaceId,
      );
      expect(foreign.balance).toBeCloseTo(-otherExpected / 100, 4);
    },
  );
}, 60000);
