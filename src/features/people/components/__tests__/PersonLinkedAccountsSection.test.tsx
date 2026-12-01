import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { ThemeIds, getThemeColors } from '@/src/constants/design-tokens';
import { fireEvent, render } from '@/src/testing/render';
import { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';
import { StyleSheet } from 'react-native';
import { PersonLinkedAccountsSection } from '../PersonLinkedAccountsSection';

describe('PersonLinkedAccountsSection', () => {
  it('shows compact role chips with avatar identity and tinted amounts', () => {
    const onLink = jest.fn();
    const onOpenAccount = jest.fn();
    const onUnlinkAccount = jest.fn();
    const theme = getThemeColors(ThemeIds.DEEP_SPACE, 'light');
    const { queryByText, getByText, getByLabelText, getByTestId, UNSAFE_getAllByType } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <PersonLinkedAccountsSection
          personName="Dad"
          onLink={onLink}
          onOpenAccount={onOpenAccount}
          onUnlinkAccount={onUnlinkAccount}
          formatAmount={(amount, currency) => `${currency} ${amount.toFixed(2)}`}
          linkedAccounts={[
            {
              account: {
                id: 'recv' as AccountId,
                name: 'Dad (Receivable · INR)',
                accountType: AccountType.ASSET,
                currencyCode: 'INR',
                color: '#3B82F6',
                icon: 'safe',
              },
              unassignedState: { ledgerBalanceInNormalDirection: 200 },
            },
            {
              account: {
                id: 'exp' as AccountId,
                name: 'Dad',
                accountType: AccountType.EXPENSE,
                currencyCode: 'INR',
              },
              unassignedState: { ledgerBalanceInNormalDirection: 4499840.49 },
            },
          ]}
        />
      </ThemeOverride>,
    );

    // Person page already shows "Dad"; chips use short role labels instead of full synthetic names.
    expect(queryByText('Dad (Receivable · INR)')).toBeNull();
    expect(getByText('Receivable')).toBeTruthy();
    expect(getByText('Expense')).toBeTruthy();
    expect(getByText('INR 200.00')).toBeTruthy();
    expect(getByText('INR 4499840.49')).toBeTruthy();

    expect(StyleSheet.flatten(getByText('Receivable').props.style)).toEqual(
      expect.objectContaining({ color: theme.text }),
    );
    expect(StyleSheet.flatten(getByText('INR 200.00').props.style)).toEqual(
      expect.objectContaining({ color: theme.income }),
    );
    expect(StyleSheet.flatten(getByText('INR 4499840.49').props.style)).toEqual(
      expect.objectContaining({ color: theme.expense }),
    );

    const avatars = UNSAFE_getAllByType(AccountAvatar);
    expect(avatars).toHaveLength(2);
    expect(
      avatars.find(avatar => avatar.props.account.name === 'Dad (Receivable · INR)'),
    ).toBeTruthy();
    expect(avatars.find(avatar => avatar.props.account.name === 'Dad')).toBeTruthy();

    expect(
      getByLabelText(
        /Dad \(Receivable · INR\)\. Money you'll get back: INR 200\.00\. Open account for Dad/,
      ),
    ).toBeTruthy();
    expect(
      getByLabelText(/Dad\. Money you won't get back: INR 4499840.49\. Open account for Dad/),
    ).toBeTruthy();

    fireEvent.press(getByTestId('person-linked-account-recv'));
    expect(onOpenAccount).toHaveBeenCalledWith('recv');

    fireEvent(getByTestId('person-linked-account-recv'), 'onLongPress');
    expect(onUnlinkAccount).toHaveBeenCalledWith('recv');
  });
});
