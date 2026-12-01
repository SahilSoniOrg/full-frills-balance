import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { AccountCategoryPill } from '@/src/components/accounts/AccountCategoryPill';
import { AccountInlineLabel } from '@/src/components/accounts/AccountInlineLabel';
import { Size, ThemeIds } from '@/src/constants';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { render } from '@/src/testing/render';
import { AccountType } from '@/src/types/enums';
import { Icon } from '@/src/types/domainIcons';

const account = {
  name: 'Everyday Checking',
  accountType: AccountType.ASSET,
  color: '#3B82F6',
  icon: Icon.Wallet,
};

function renderLabel(props: React.ComponentProps<typeof AccountInlineLabel>) {
  return render(
    <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
      <AccountInlineLabel account={account} {...props} />
    </ThemeOverride>,
  );
}

describe('AccountInlineLabel', () => {
  it('renders the account avatar by default', () => {
    const { UNSAFE_getByType, UNSAFE_queryByType } = renderLabel({});

    const avatar = UNSAFE_getByType(AccountAvatar);
    expect(avatar.props.account).toBe(account);
    expect(avatar.props.size).toBe(Size.iconXs);
    expect(UNSAFE_queryByType(AccountCategoryPill)).toBeNull();
  });

  it('renders the category pill for marker="type"', () => {
    const { UNSAFE_getByType, UNSAFE_queryByType } = renderLabel({ marker: 'type' });

    expect(UNSAFE_getByType(AccountCategoryPill)).toBeTruthy();
    expect(UNSAFE_queryByType(AccountAvatar)).toBeNull();
  });

  it('renders neither marker for marker="none"', () => {
    const { UNSAFE_queryByType, getByText } = renderLabel({ marker: 'none' });

    expect(UNSAFE_queryByType(AccountAvatar)).toBeNull();
    expect(UNSAFE_queryByType(AccountCategoryPill)).toBeNull();
    expect(getByText('Everyday Checking')).toBeTruthy();
  });

  it('keeps showIcon as an icon shim', () => {
    const { UNSAFE_getByType, UNSAFE_queryByType } = renderLabel({ showIcon: true });

    expect(UNSAFE_getByType(AccountAvatar)).toBeTruthy();
    expect(UNSAFE_queryByType(AccountCategoryPill)).toBeNull();
  });

  it('maps showIcon={false} to the type pill', () => {
    const { UNSAFE_getByType, UNSAFE_queryByType } = renderLabel({ showIcon: false });

    expect(UNSAFE_getByType(AccountCategoryPill)).toBeTruthy();
    expect(UNSAFE_queryByType(AccountAvatar)).toBeNull();
  });

  it('lets marker win over showIcon', () => {
    const { UNSAFE_getByType, UNSAFE_queryByType } = renderLabel({
      showIcon: true,
      marker: 'type',
    });

    expect(UNSAFE_getByType(AccountCategoryPill)).toBeTruthy();
    expect(UNSAFE_queryByType(AccountAvatar)).toBeNull();
  });
});
