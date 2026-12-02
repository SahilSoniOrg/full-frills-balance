import { ONBOARDING_STRINGS } from '@/src/constants/copy/domains/onboardingStrings';
import { PlannedPaymentInterval } from '@/src/types/enums';
import dayjs from 'dayjs';
import { incomeRecurrence, isMoneyReady, isSpendableAccount, nextDateOnDayOfMonth } from '../draft';
import { projectCashClarityDraft, findSafeToSpendChartPoint } from '../projectCashClarityDraft';
import { mapDraftToWorkplaceOutput } from '../mapToWorkplaceOutput';
import { confirmIncome, confirmMoney, confirmPayments } from '../spokenConfirm';
import { cashClarityDraft as draft, cashClarityNow as now } from './cashClarityTestFixtures';

describe('projectCashClarityDraft', () => {
  it('uses liquid cash as Safe to Spend when nothing else is reserved', () => {
    const result = projectCashClarityDraft(draft(), now);
    expect(result.safeToSpend).toBe(50000);
    expect(result.shortfall).toBe(0);
    expect(result.liquidNow).toBe(50000);
    expect(findSafeToSpendChartPoint(result.chart, result.safeToSpend)?.x).toBe(result.chart[0]?.x);
  });

  it('does not treat a credit card balance as spendable cash', () => {
    const result = projectCashClarityDraft(
      draft({
        accounts: [{ id: 'card', kind: 'card', name: 'Credit Card', balance: 12000 }],
      }),
      now,
    );
    expect(result.liquidNow).toBe(0);
    expect(result.safeToSpend).toBe(0);
  });

  it('does not treat protected savings as spendable cash', () => {
    const result = projectCashClarityDraft(
      draft({
        accounts: [
          { id: 'save', kind: 'savings', name: 'Savings', balance: 80000, spendable: false },
        ],
      }),
      now,
    );
    expect(result.liquidNow).toBe(0);
  });

  it('does not invent income for skipped answers', () => {
    const skipped = projectCashClarityDraft(draft({ income: { kind: 'skipped' } }), now);
    expect(skipped.expectedIncomeInWindow).toBe(0);
    expect(skipped.omitted).toContain('No expected income included');
  });

  it('reduces Safe to Spend for a planned payment inside the window', () => {
    const without = projectCashClarityDraft(draft(), now);
    const withRent = projectCashClarityDraft(
      draft({
        commitment: {
          kind: 'payment',
          items: [
            {
              id: 'rent',
              name: 'Rent',
              type: 'rent',
              amount: 25000,
              dueDate: now.add(5, 'day').valueOf(),
            },
          ],
        },
      }),
      now,
    );
    expect(withRent.safeToSpend).toBeLessThan(without.safeToSpend);
    expect(withRent.safeToSpend).toBe(25000);
    expect(withRent.chart).toHaveLength(withRent.windowDays);
    expect(withRent.chart[0]?.y).toBe(50000);
    expect(withRent.chart.find(point => point.events.some(event => event.name === 'Rent'))?.y).toBe(
      25000,
    );
    expect(findSafeToSpendChartPoint(withRent.chart, withRent.safeToSpend)?.y).toBe(25000);
    expect(
      findSafeToSpendChartPoint(withRent.chart, withRent.safeToSpend)?.events.some(
        event => event.name === 'Rent',
      ),
    ).toBe(true);
  });

  it('keeps income outside the projection window out of Safe to Spend', () => {
    const result = projectCashClarityDraft(
      draft({
        income: {
          kind: 'recurring',
          items: [
            {
              id: 'salary',
              name: 'Salary',
              source: 'salary',
              amount: 80000,
              interval: PlannedPaymentInterval.MONTHLY,
              intervalN: 1,
              nextDate: now.add(45, 'day').valueOf(),
            },
          ],
        },
      }),
      now,
    );
    expect(result.safeToSpend).toBe(50000);
    expect(result.expectedIncomeInWindow).toBe(0);
    expect(result.ahead.find(beat => beat.key === 'salary')?.subtitle).toBe(
      'Outside the next 30 days, so it is not counted yet.',
    );
  });

  it('previews a Wednesday fortnightly payday on the same selected date that setup saves', () => {
    const result = projectCashClarityDraft(
      draft({
        income: {
          kind: 'recurring',
          items: [
            {
              id: 'salary',
              name: 'Salary',
              source: 'salary',
              amount: 80000,
              interval: PlannedPaymentInterval.WEEKLY,
              intervalN: 2,
              nextDate: dayjs('2026-09-30T18:45:00').valueOf(),
            },
          ],
        },
      }),
      dayjs('2026-09-14T10:00:00'),
    );
    const payday = result.chart.find(point => point.events.some(event => event.name === 'Salary'));

    expect(dayjs(payday?.x).format('YYYY-MM-DD')).toBe('2026-09-30');
    expect(payday?.events).toContainEqual(
      expect.objectContaining({ name: 'Salary', amount: 80000, kind: 'INFLOW' }),
    );
  });

  it('explains in-window planned payments on the clarity lines', () => {
    const result = projectCashClarityDraft(
      draft({
        commitment: {
          kind: 'payment',
          items: [
            {
              id: 'rent',
              name: 'Rent',
              type: 'rent',
              amount: 25000,
              dueDate: now.add(5, 'day').valueOf(),
            },
          ],
        },
      }),
      now,
    );
    expect(result.plannedOutflowInWindow).toBe(25000);
    expect(result.ahead.find(beat => beat.key === 'rent')?.amount).toBe(25000);
  });

  it('limits Safe to Spend to the lowest balance and shows the full forecast end balance', () => {
    const result = projectCashClarityDraft(
      draft({
        income: {
          kind: 'recurring',
          items: [
            {
              id: 'salary',
              name: 'Salary',
              source: 'salary',
              amount: 300000,
              interval: PlannedPaymentInterval.MONTHLY,
              intervalN: 1,
              nextDate: nextDateOnDayOfMonth(25, now).valueOf(),
            },
          ],
        },
        commitment: {
          kind: 'payment',
          items: [
            {
              id: 'rent',
              name: 'Rent',
              type: 'rent',
              amount: 22000,
              dueDate: nextDateOnDayOfMonth(1, now).valueOf(),
            },
          ],
        },
        budget: { kind: 'set', items: [{ id: 'food', name: 'Food', amount: 9000 }] },
      }),
      now,
    );
    expect(result.budgetReserveInWindow).toBeGreaterThan(9000);
    expect(result.plannedOutflowInWindow).toBe(22000);
    expect(result.projectedRoom).toBe(
      50000 + 300000 - result.plannedOutflowInWindow - result.budgetReserveInWindow,
    );
    expect(result.safeToSpend).toBe(44176.47);
    expect(result.heldNow).toBe(5823.53);
    expect(result.ahead.find(beat => beat.key === 'salary')?.subtitle).toBe(
      ONBOARDING_STRINGS.clarityIncomeSubtitle('25 Sep'),
    );
    expect(result.ahead.find(beat => beat.key === 'rent')?.subtitle).toBe(
      ONBOARDING_STRINGS.clarityPaymentAfter('1 Oct'),
    );
    expect(result.safeToSpend).toBeLessThan(result.liquidNow);
  });

  it('keeps Safe to Spend at zero when a bill creates a shortfall before income', () => {
    const result = projectCashClarityDraft(
      draft({
        income: {
          kind: 'recurring',
          items: [
            {
              id: 'salary',
              name: 'Salary',
              source: 'salary',
              amount: 40000,
              interval: PlannedPaymentInterval.MONTHLY,
              intervalN: 1,
              nextDate: now.add(10, 'day').valueOf(),
            },
          ],
        },
        commitment: {
          kind: 'payment',
          items: [
            {
              id: 'rent',
              name: 'Rent',
              type: 'rent',
              amount: 60000,
              dueDate: now.add(5, 'day').valueOf(),
            },
          ],
        },
      }),
      now,
    );

    expect(result.safeToSpend).toBe(0);
    expect(result.shortfall).toBe(10000);
    expect(result.projectedRoom).toBe(30000);
    expect(findSafeToSpendChartPoint(result.chart, result.safeToSpend)).toBeUndefined();
  });

  it('does not treat unset savings as spendable cash', () => {
    expect(
      isSpendableAccount({ id: 'save', kind: 'savings', name: 'Savings', balance: 80000 }),
    ).toBe(false);
    expect(isMoneyReady([{ id: 'save', kind: 'savings', name: 'Savings', balance: 80000 }])).toBe(
      false,
    );
    expect(
      isMoneyReady([
        { id: 'save', kind: 'savings', name: 'Savings', balance: 80000, spendable: true },
      ]),
    ).toBe(true);
  });

  it.each([
    { daysUntilPayment: 5, expectedOutflow: 10000, expectedClosingCash: 40000 },
    { daysUntilPayment: 45, expectedOutflow: 0, expectedClosingCash: 50000 },
  ])(
    'explains the effect of a card payment due in $daysUntilPayment days',
    ({ daysUntilPayment, expectedOutflow, expectedClosingCash }) => {
      const result = projectCashClarityDraft(
        draft({
          accounts: [
            { id: 'main', kind: 'bank', name: 'Bank', balance: 50000 },
            {
              id: 'card',
              kind: 'card',
              name: 'Credit Card',
              balance: 12000,
              cardPaymentAmount: 10000,
              cardPaymentDate: now.add(daysUntilPayment, 'day').valueOf(),
            },
          ],
        }),
        now,
      );
      expect(result.liquidNow).toBe(50000);
      expect(result.plannedOutflowInWindow).toBe(expectedOutflow);
      expect(result.projectedRoom).toBe(expectedClosingCash);
      expect(result.safeToSpend).toBe(expectedClosingCash);
    },
  );

  it('sums more than one spendable account into liquid cash', () => {
    const result = projectCashClarityDraft(
      draft({
        accounts: [
          { id: 'bank', kind: 'bank', name: 'Bank', balance: 50000 },
          { id: 'cash', kind: 'cash', name: 'Cash', balance: 2000 },
        ],
      }),
      now,
    );
    expect(result.liquidNow).toBe(52000);
    expect(result.safeToSpend).toBe(52000);
  });
});

describe('mapDraftToWorkplaceOutput', () => {
  it('maps the conversational answers onto the existing workplace setup output', () => {
    const output = mapDraftToWorkplaceOutput(
      draft({
        income: {
          kind: 'recurring',
          items: [
            {
              id: 'salary',
              name: 'Salary',
              source: 'salary',
              amount: 80000,
              interval: PlannedPaymentInterval.MONTHLY,
              intervalN: 1,
              nextDate: now.add(10, 'day').valueOf(),
            },
          ],
        },
        commitment: {
          kind: 'payment',
          items: [
            {
              id: 'rent',
              name: 'Rent',
              type: 'rent',
              amount: 25000,
              dueDate: now.add(16, 'day').valueOf(),
            },
          ],
        },
        budget: { kind: 'set', items: [{ id: 'food', name: 'Food', amount: 8000 }] },
      }),
    );
    expect(output.name.value).toBe('Personal');
    expect(output.baseCurrency.value).toBe('INR');
    expect(output.selectedAccounts.map(item => item.name)).toEqual(['Bank']);
    expect(output.selectedCategories.some(item => item.name === 'Groceries')).toBe(true);
    expect(output.selectedCategories.some(item => item.name === 'Salary')).toBe(true);
    expect(output.selectedCategories.some(item => item.name === 'Rent')).toBe(true);
  });
});

describe('spoken confirmations', () => {
  it('totals spendable cash by type, excluding protected savings and cards', () => {
    expect(
      confirmMoney(
        [
          { id: 'bank', kind: 'bank', name: 'Bank', balance: 50000 },
          { id: 'save', kind: 'savings', name: 'Savings', balance: 80000, spendable: false },
          {
            id: 'card',
            kind: 'card',
            name: 'Card',
            balance: 12000,
            cardPaymentAmount: 2000,
            cardPaymentDate: now.add(17, 'day').valueOf(),
          },
        ],
        'INR',
      ),
    ).toBe('Got it. ₹50,000 you have in banks.');
  });

  it('keeps skipped income from sounding like a forecast', () => {
    expect(confirmIncome([], 'INR')).toBe(
      'No expected income included. Safe to Spend is only cash you have.',
    );
  });

  it('notes income as amounts hitting accounts', () => {
    expect(
      confirmIncome(
        [
          {
            id: 'salary',
            name: 'Salary',
            source: 'salary',
            amount: 20000,
            interval: PlannedPaymentInterval.MONTHLY,
            intervalN: 1,
            nextDate: dayjs('2026-09-25').valueOf(),
          },
          {
            id: 'gigs',
            name: 'Freelance',
            source: 'freelance',
            amount: 50000,
            interval: PlannedPaymentInterval.MONTHLY,
            intervalN: 1,
            nextDate: dayjs('2026-09-20').valueOf(),
          },
        ],
        'INR',
      ),
    ).toBe(
      'Noted, ₹20,000 for Salary on September 25 and ₹50,000 for Freelance on September 20 hits your accounts.',
    );
  });

  it('keeps planned payments as a reminder, not a ledger row', () => {
    expect(
      confirmPayments(
        [
          {
            id: 'rent',
            name: 'Rent',
            type: 'rent',
            amount: 5000,
            dueDate: dayjs('2026-10-01').valueOf(),
          },
        ],
        'INR',
      ),
    ).toBe('₹5,000 for Rent on October 1 — we’ll keep that in mind.');
  });
});

describe('onboarding date and amount helpers', () => {
  it('uses the next upcoming day of month, not a past date this month', () => {
    expect(nextDateOnDayOfMonth(25, dayjs('2026-09-14')).format('YYYY-MM-DD')).toBe('2026-09-25');
    expect(nextDateOnDayOfMonth(1, dayjs('2026-09-14')).format('YYYY-MM-DD')).toBe('2026-10-01');
    expect(nextDateOnDayOfMonth(25, dayjs('2026-09-26')).format('YYYY-MM-DD')).toBe('2026-10-25');
  });

  it.each([
    ['BIWEEKLY', PlannedPaymentInterval.WEEKLY, 2],
    ['MONTHLY', PlannedPaymentInterval.MONTHLY, 1],
    ['WEEKLY', PlannedPaymentInterval.WEEKLY, 1],
  ] as const)(
    'maps %s income cadence to planned-payment interval fields',
    (cadence, interval, intervalN) => {
      expect(incomeRecurrence(cadence)).toEqual({ interval, intervalN });
    },
  );
});
