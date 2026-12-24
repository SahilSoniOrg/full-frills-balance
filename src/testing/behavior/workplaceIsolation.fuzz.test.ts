import { snapshotService } from '@/src/data/cache/SnapshotService';
import { accountQueryRepository, accountWriteRepository } from '@/src/data/repositories/account';
import { budgetRepository } from '@/src/data/repositories/BudgetRepository';
import { journalQueryRepository } from '@/src/data/repositories/journal/journalQueryRepository';
import { plannedPaymentRepository } from '@/src/data/repositories/PlannedPaymentRepository';
import { storage } from '@/src/data/storage/storage';
import { balanceReadService } from '@/src/services/balance/balanceReadService';
import { budgetWriteService } from '@/src/services/budget/budgetWriteService';
import { journalService } from '@/src/services/journal/journalDomainService';
import { createPlannedPayment } from '@/src/services/planned-payment/plannedPaymentCommands';
import { preferences } from '@/src/services/preferences';
import { rebuildQueueService } from '@/src/services/RebuildQueueService';
import { WORKPLACE_SCOPED_TABLE_NAMES } from '@/src/services/workplace/workplaceDataTables';
import { workplaceService } from '@/src/services/WorkplaceService';
import { balancedUsdExpenseTransactions } from '@/src/testing/journalFixtures';
import { resetDatabase } from '@/src/testing/resetDatabase';
import { AccountType, PlannedPaymentInterval } from '@/src/types/enums';
import { Icon } from '@/src/types/domainIcons';
import type { AccountId, WorkplaceId } from '@/src/types/ids';
import { fuzzStateMachine } from './explore';
import {
  assertNoWorkplaceDatabaseLeaks,
  assertNoWorkplaceStorageLeaks,
  withLeakGuard,
} from './leakGuard';

jest.mock('@/src/services/widgets/nativeWidgetAdapter', () => {
  const { createNativeWidgetsStub } = jest.requireActual('@/src/testing/mockNativeWidgets');
  return {
    loadNativeWidgetAdapter: jest.fn(async () => createNativeWidgetsStub()),
  };
});

type WorkplaceSlot = {
  id: WorkplaceId;
  marker: string;
  cashId: AccountId;
  expenseId: AccountId;
  expenseCents: number;
  journalCount: number;
  budgetCount: number;
  plannedCount: number;
  snapshotToken: string | null;
  deleted: boolean;
};

type IsolationModel = {
  workplaces: WorkplaceSlot[];
  activeId: WorkplaceId | undefined;
  deletedIds: WorkplaceId[];
  nextDate: number;
  seq: number;
};

type IsolationAction =
  | { type: 'postJournal'; slot: number; cents: number }
  | { type: 'createBudget'; slot: number; amount: number }
  | { type: 'createPlanned'; slot: number; amount: number }
  | { type: 'saveSnapshot'; slot: number; token: string }
  | { type: 'switchWorkplace'; slot: number }
  | { type: 'deleteWorkplace'; slot: number }
  | { type: 'recreateDeletedWorkplace'; deletedIndex: number };

async function provisionSlot(id: WorkplaceId, marker: string): Promise<WorkplaceSlot> {
  await workplaceService.createWorkplace(`Workspace ${marker}`, Icon.Wallet, {
    id,
    currencyCode: 'USD',
  });
  const cash = await accountWriteRepository.create({
    name: `${marker}-Cash`,
    accountType: AccountType.ASSET,
    currencyCode: 'USD',
    workplaceId: id,
  });
  const expense = await accountWriteRepository.create({
    name: `${marker}-Expense`,
    accountType: AccountType.EXPENSE,
    currencyCode: 'USD',
    workplaceId: id,
  });
  return {
    id,
    marker,
    cashId: cash.id,
    expenseId: expense.id,
    expenseCents: 0,
    journalCount: 0,
    budgetCount: 0,
    plannedCount: 0,
    snapshotToken: null,
    deleted: false,
  };
}

describe('Workplace isolation & cross-workspace leak fuzzing', () => {
  it('prevents data, balance, search, and MMKV snapshot leaks across workplace switches and deletions', async () => {
    await withLeakGuard(
      async () => {
        await fuzzStateMachine<IsolationModel, IsolationAction>({
          initialModel: async () => {
            rebuildQueueService.stop();
            snapshotService.clearSnapshots();
            storage.clearAll();
            await resetDatabase();

            const slots = [
              await provisionSlot('wp-iso-alpha' as WorkplaceId, 'ALPHA'),
              await provisionSlot('wp-iso-beta' as WorkplaceId, 'BETA'),
              await provisionSlot('wp-iso-gamma' as WorkplaceId, 'GAMMA'),
            ];
            await workplaceService.switchWorkplace(slots[0].id);

            return {
              workplaces: slots,
              activeId: slots[0].id,
              deletedIds: [],
              nextDate: 1700000000000,
              seq: 1,
            };
          },
          boundaryActions: [
            { type: 'postJournal', slot: 0, cents: 1500 },
            { type: 'postJournal', slot: 1, cents: 2700 },
            { type: 'saveSnapshot', slot: 0, token: 'snap-ALPHA-1' },
            { type: 'saveSnapshot', slot: 1, token: 'snap-BETA-1' },
            { type: 'switchWorkplace', slot: 1 },
            { type: 'deleteWorkplace', slot: 0 },
          ],
          actions: [
            {
              name: 'postJournal',
              canRun: model => model.workplaces.some(w => !w.deleted),
              generate: (rng, model) => {
                const live = model.workplaces
                  .map((w, idx) => (!w.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'postJournal',
                  slot: rng.pick(live as [number, ...number[]]),
                  cents: rng.pick([100, 550, 1234, 9999] as const),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'postJournal') return;
                const wp = model.workplaces[action.slot];
                await journalService.createJournal(
                  {
                    description: `${wp.marker}-entry-${model.seq++}`,
                    journalDate: model.nextDate++,
                    currencyCode: 'USD',
                    transactions: balancedUsdExpenseTransactions(
                      wp.cashId,
                      wp.expenseId,
                      action.cents / 100,
                    ),
                  },
                  wp.id,
                );
                wp.expenseCents += action.cents;
                wp.journalCount += 1;
              },
            },
            {
              name: 'createBudget',
              canRun: model => model.workplaces.some(w => !w.deleted),
              generate: (rng, model) => {
                const live = model.workplaces
                  .map((w, idx) => (!w.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'createBudget',
                  slot: rng.pick(live as [number, ...number[]]),
                  amount: rng.pick([200, 500, 1200] as const),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'createBudget') return;
                const wp = model.workplaces[action.slot];
                await budgetWriteService.createBudget(
                  wp.id,
                  {
                    name: `${wp.marker}-budget-${model.seq++}`,
                    amount: action.amount,
                    currencyCode: 'USD',
                    startMonth: '2026-10',
                  },
                  [wp.expenseId],
                );
                wp.budgetCount += 1;
              },
            },
            {
              name: 'createPlanned',
              canRun: model => model.workplaces.some(w => !w.deleted),
              generate: (rng, model) => {
                const live = model.workplaces
                  .map((w, idx) => (!w.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'createPlanned',
                  slot: rng.pick(live as [number, ...number[]]),
                  amount: rng.pick([25, 99, 400] as const),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'createPlanned') return;
                const wp = model.workplaces[action.slot];
                await createPlannedPayment(wp.id, {
                  name: `${wp.marker}-plan-${model.seq++}`,
                  amount: action.amount,
                  currencyCode: 'USD',
                  fromAccountId: wp.cashId,
                  toAccountId: wp.expenseId,
                  intervalN: 1,
                  intervalType: PlannedPaymentInterval.MONTHLY,
                  startDate: Date.now() + 7 * 24 * 60 * 60 * 1000,
                  isAutoPost: false,
                });
                wp.plannedCount += 1;
              },
            },
            {
              name: 'saveSnapshot',
              canRun: model => model.workplaces.some(w => !w.deleted),
              generate: (rng, model) => {
                const live = model.workplaces
                  .map((w, idx) => (!w.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                const slot = rng.pick(live as [number, ...number[]]);
                return {
                  type: 'saveSnapshot',
                  slot,
                  token: `snap-${model.workplaces[slot].marker}-${model.seq++}`,
                };
              },
              run: async (model, action) => {
                if (action.type !== 'saveSnapshot') return;
                const wp = model.workplaces[action.slot];
                snapshotService.saveDashboardSnapshot(wp.id, { token: action.token });
                wp.snapshotToken = action.token;
              },
            },
            {
              name: 'switchWorkplace',
              canRun: model => model.workplaces.some(w => !w.deleted),
              generate: (rng, model) => {
                const live = model.workplaces
                  .map((w, idx) => (!w.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'switchWorkplace',
                  slot: rng.pick(live as [number, ...number[]]),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'switchWorkplace') return;
                const wp = model.workplaces[action.slot];
                await workplaceService.switchWorkplace(wp.id);
                model.activeId = wp.id;
              },
            },
            {
              name: 'deleteWorkplace',
              canRun: model => model.workplaces.filter(w => !w.deleted).length > 1,
              generate: (rng, model) => {
                const live = model.workplaces
                  .map((w, idx) => (!w.deleted ? idx : -1))
                  .filter(idx => idx !== -1);
                return {
                  type: 'deleteWorkplace',
                  slot: rng.pick(live as [number, ...number[]]),
                };
              },
              run: async (model, action) => {
                if (action.type !== 'deleteWorkplace') return;
                const wp = model.workplaces[action.slot];
                const result = await workplaceService.deleteWorkplace(wp.id);
                expect(['committed', 'committed_with_warnings']).toContain(result.status);
                wp.deleted = true;
                wp.snapshotToken = null;
                model.deletedIds.push(wp.id);
                if (model.activeId === wp.id) {
                  model.activeId = undefined;
                }
              },
            },
            {
              name: 'recreateDeletedWorkplace',
              canRun: model => model.deletedIds.length > 0,
              generate: (rng, model) => ({
                type: 'recreateDeletedWorkplace',
                deletedIndex: rng.int(0, model.deletedIds.length - 1),
              }),
              run: async (model, action) => {
                if (action.type !== 'recreateDeletedWorkplace') return;
                const [id] = model.deletedIds.splice(action.deletedIndex, 1);
                const idx = model.workplaces.findIndex(w => w.id === id);
                const oldMarker = model.workplaces[idx].marker;
                model.workplaces[idx] = await provisionSlot(id, `${oldMarker}2`);
              },
            },
          ],
          assertInvariants: async model => {
            await rebuildQueueService.flush();

            expect(preferences.device.activeWorkplaceId).toBe(model.activeId);

            const liveMarkers = model.workplaces.filter(w => !w.deleted).map(w => w.marker);

            for (const wp of model.workplaces) {
              if (wp.deleted) {
                await assertNoWorkplaceDatabaseLeaks(wp.id, WORKPLACE_SCOPED_TABLE_NAMES);
                assertNoWorkplaceStorageLeaks(wp.id);
                expect(snapshotService.getDashboardSnapshot(wp.id)).toBeNull();
                continue;
              }

              const foreignMarkers = liveMarkers.filter(m => m !== wp.marker);

              const accounts = await accountQueryRepository.findAll(wp.id);
              for (const account of accounts) {
                expect(account.workplaceId).toBe(wp.id);
                for (const foreign of foreignMarkers) {
                  expect(account.name).not.toContain(foreign);
                }
              }

              const cashBalance = await balanceReadService.getAccountBalance(wp.cashId, wp.id);
              const expenseBalance = await balanceReadService.getAccountBalance(
                wp.expenseId,
                wp.id,
              );
              expect(cashBalance.balance).toBeCloseTo(-wp.expenseCents / 100, 4);
              expect(expenseBalance.balance).toBeCloseTo(wp.expenseCents / 100, 4);

              const journals = await journalQueryRepository.findRecentActive(wp.id, 200);
              expect(journals).toHaveLength(wp.journalCount);
              for (const journal of journals) {
                expect(journal.workplaceId).toBe(wp.id);
                expect(journal.description).toContain(wp.marker);
              }

              const budgets = await budgetRepository.findAllActive(wp.id);
              expect(budgets).toHaveLength(wp.budgetCount);
              for (const budget of budgets) {
                expect(budget.workplaceId).toBe(wp.id);
                expect(budget.name).toContain(wp.marker);
              }

              const planned = await plannedPaymentRepository.findAllActive(wp.id);
              expect(planned).toHaveLength(wp.plannedCount);
              for (const item of planned) {
                expect(item.workplaceId).toBe(wp.id);
                expect(item.name).toContain(wp.marker);
              }

              const snap = snapshotService.getDashboardSnapshot<{ token: string }>(wp.id);
              if (wp.snapshotToken) {
                expect(snap).toEqual({ token: wp.snapshotToken });
              } else {
                expect(snap).toBeNull();
              }
            }
          },
          teardown: async () => {
            rebuildQueueService.stop();
            snapshotService.clearSnapshots();
          },
        });
      },
      {
        checkTimers: false,
        allowedConsoleWarnings: [/Widget cleanup failed after deletion/],
      },
    );
  }, 90000);
});
