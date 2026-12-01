import { peopleStrings } from '@/src/constants/copy/domains/peopleStrings';
import { fireEvent, render } from '@/src/testing/render';
import { AccountType } from '@/src/types/enums';
import { asAccountId } from '@/src/types/ids';
import { PersonLinkedAccountsSection } from '../PersonLinkedAccountsSection';

describe('PersonLinkedAccountsSection', () => {
  it('keeps categories compact and opens the named accounts in the selected category', () => {
    const onLink = jest.fn();
    const onOpenAccount = jest.fn();
    const onUnlinkAccount = jest.fn();
    const { getByRole, getByTestId, getByText, queryByText } = render(
      <PersonLinkedAccountsSection
        onLink={onLink}
        onOpenAccount={onOpenAccount}
        onUnlinkAccount={onUnlinkAccount}
        formatAmount={(amount, currency) => `${currency} ${amount.toFixed(2)}`}
        linkedAccounts={[
          {
            account: {
              id: asAccountId('recv'),
              name: 'Travel advance',
              accountType: AccountType.ASSET,
              currencyCode: 'INR',
            },
            unassignedState: { ledgerBalanceInNormalDirection: 200 },
          },
          {
            account: {
              id: asAccountId('exp-1'),
              name: 'Dinner',
              accountType: AccountType.EXPENSE,
              currencyCode: 'INR',
            },
            unassignedState: { ledgerBalanceInNormalDirection: 100 },
          },
          {
            account: {
              id: asAccountId('exp-2'),
              name: 'Train fare',
              accountType: AccountType.EXPENSE,
              currencyCode: 'INR',
            },
            unassignedState: { ledgerBalanceInNormalDirection: 250 },
          },
        ]}
      />,
    );

    expect(
      getByRole('button', { name: `${peopleStrings.accountCategories.receivable}, INR 200.00` }),
    ).toBeTruthy();
    expect(
      getByRole('button', {
        name: `${peopleStrings.accountCategories.payable}, ${peopleStrings.noLinkedAccounts}`,
      }),
    ).toBeTruthy();
    expect(getByRole('button', { name: 'Income, No accounts linked' })).toBeTruthy();
    expect(queryByText('Dinner')).toBeNull();

    const expense = getByRole('button', { name: 'Expense, INR 350.00' });
    fireEvent.press(expense);
    expect(getByText('Expense accounts')).toBeTruthy();
    expect(getByText('Dinner')).toBeTruthy();
    expect(getByText('Train fare')).toBeTruthy();
    expect(queryByText('Travel advance')).toBeNull();

    fireEvent.press(getByTestId('person-linked-account-exp-1'));
    expect(onOpenAccount).toHaveBeenCalledWith('exp-1');

    fireEvent.press(expense);
    fireEvent.press(getByRole('button', { name: 'Unlink Train fare' }));
    expect(onUnlinkAccount).toHaveBeenCalledWith('exp-2');
    expect(onOpenAccount).toHaveBeenCalledTimes(1);

    fireEvent.press(getByRole('button', { name: 'Income, No accounts linked' }));
    fireEvent.press(getByRole('button', { name: 'Link income account' }));
    expect(onLink).toHaveBeenCalledWith(AccountType.INCOME);
  });

  it('shows an account count for categories with more than one currency', () => {
    const { getByRole } = render(
      <PersonLinkedAccountsSection
        onLink={jest.fn()}
        onOpenAccount={jest.fn()}
        formatAmount={(amount, currency) => `${currency} ${amount.toFixed(2)}`}
        linkedAccounts={['USD', 'INR'].map(currencyCode => ({
          account: {
            id: asAccountId(currencyCode),
            name: currencyCode,
            accountType: AccountType.ASSET,
            currencyCode,
          },
          unassignedState: { ledgerBalanceInNormalDirection: 200 },
        }))}
      />,
    );

    expect(
      getByRole('button', { name: `${peopleStrings.accountCategories.receivable}, 2 accounts` }),
    ).toBeTruthy();
  });
});
