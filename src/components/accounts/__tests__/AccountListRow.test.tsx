import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { AccountListRow } from '@/src/components/accounts/AccountListRow';
import { ThemeIds } from '@/src/constants';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { render, screen } from '@/src/testing/render';
import { Icon } from '@/src/types/domainIcons';
import { AccountType } from '@/src/types/enums';
import type { AccountId } from '@/src/types/ids';
import { StyleSheet } from 'react-native';

describe('AccountListRow', () => {
  it('uses AccountAvatar and accent-colored title text', () => {
    const item = {
      id: 'acc-1' as AccountId,
      name: 'Vacation',
      accountType: AccountType.ASSET,
      currencyCode: 'INR',
      color: '#3B82F6',
      icon: Icon.Safe,
    };

    render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <AccountListRow item={item} />
      </ThemeOverride>,
    );

    expect(screen.UNSAFE_getByType(AccountAvatar).props).toMatchObject({
      account: item,
    });
    expect(StyleSheet.flatten(screen.getByText('Vacation').props.style)).toEqual(
      expect.objectContaining({ color: '#3B82F6' }),
    );
  });
});
