import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { AppConfig } from '@/src/constants';
import type { SafeToSpendLabels } from '@/src/features/dashboard/types/SafeToSpendViewModel';
import { DebtType } from '@/src/services/simulation/types';
import { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';
import { render } from '@/src/testing/render';
import { CommittedStepBreakdown } from '../explanation/CommittedStepBreakdown';
import { DebtsStepBreakdown } from '../explanation/DebtsStepBreakdown';
import { SafeToSpendLedger } from '../SafeToSpendLedger';

jest.mock('@/src/features/dashboard/hooks/useDashboardFeatureActions', () => ({
  useDashboardFeatureActions: () => ({
    openAccount: jest.fn(),
    openPlannedPayment: jest.fn(),
  }),
}));

jest.mock('@/src/components/shared/moneyFormat', () => ({
  useStsMoneyFormat:
    () =>
    (amount: number, currency: string, options: { prefix?: string } = {}) =>
      `${options.prefix ?? ''}${currency} ${amount.toFixed(2)}`,
}));

const labels = AppConfig.strings.dashboard.safeToSpendUi as unknown as SafeToSpendLabels;
const formatSts = (amount: number, currency: string, options: { prefix?: string } = {}) =>
  `${options.prefix ?? ''}${currency} ${amount.toFixed(2)}`;

describe('dashboard account identity breakdowns', () => {
  it('renders AccountAvatar beside debt account names', () => {
    const { UNSAFE_getByType, getByText } = render(
      <DebtsStepBreakdown
        debt={[
          {
            accountId: 'debt-1' as AccountId,
            accountName: 'Credit Card',
            amount: 120,
            type: DebtType.PLANNED_PAYMENT,
            dayOffset: 3,
          },
        ]}
        labels={labels}
        totalLiabilities={200}
        committedLiabilities={120}
        currencyCode="INR"
        formatSts={formatSts}
      />,
    );

    expect(getByText('Credit Card')).toBeTruthy();
    expect(UNSAFE_getByType(AccountAvatar).props).toMatchObject({
      account: {
        name: 'Credit Card',
        accountType: AccountType.LIABILITY,
        color: null,
        icon: null,
      },
    });
  });

  it('renders AccountAvatar beside committed account names', () => {
    const { UNSAFE_getByType, getByText } = render(
      <CommittedStepBreakdown
        committed={[
          {
            accountId: 'cash-1' as AccountId,
            accountName: 'Everyday Cash',
            amount: 80,
            details: [],
          },
        ]}
        labels={labels}
        firstMajorInflowDay={null}
        currencyCode="INR"
        formatSts={formatSts}
      />,
    );

    expect(getByText('Everyday Cash')).toBeTruthy();
    expect(UNSAFE_getByType(AccountAvatar).props).toMatchObject({
      account: {
        name: 'Everyday Cash',
        accountType: AccountType.ASSET,
        color: null,
        icon: null,
      },
    });
  });

  it('renders AccountAvatar beside ledger account names with custom color', () => {
    const { UNSAFE_getByType, getByText } = render(
      <SafeToSpendLedger
        labels={labels}
        currencyCode="INR"
        liquidAssetSubtypes={[]}
        accountSummaries={[
          {
            accountId: 'cash-1' as AccountId,
            accountName: 'Vacation Fund',
            color: '#3B82F6',
            startingBalance: 500,
            safeToSpend: 400,
            shortfall: 0,
            minBalance: 100,
          },
        ]}
      />,
    );

    expect(getByText('Vacation Fund')).toBeTruthy();
    expect(UNSAFE_getByType(AccountAvatar).props).toMatchObject({
      account: {
        name: 'Vacation Fund',
        accountType: AccountType.ASSET,
        color: '#3B82F6',
        icon: null,
      },
    });
  });
});
