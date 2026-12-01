import { AppIcon } from '@/src/components/core/AppIcon';
import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { IvyIcon } from '@/src/components/core/IvyIcon';
import { Size, ThemeIds, ThemeSchemes } from '@/src/constants';
import { ThemeOverride } from '@/src/contexts/UIContext';
import { getContrastRatio, getLuminance } from '@/src/design-system/colorMath';
import { resolveAccountAppearance } from '@/src/design-system/accountPresentation';
import { getAccountIcon } from '@/src/utils/accountIcon';
import { Icon } from '@/src/types/domainIcons';
import { AccountType } from '@/src/types/enums';
import { render } from '@/src/testing/render';

const mockTheme = ThemeSchemes[ThemeIds.DEEP_SPACE].light;

describe('AccountAvatar', () => {
  it('renders IvyIcon with custom hex fill and custom icon', () => {
    const account = {
      name: 'Vacation',
      accountType: AccountType.ASSET,
      color: '#3B82F6',
      icon: Icon.Safe,
    };

    const { UNSAFE_getByType } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <AccountAvatar account={account} testID="account-avatar" />
      </ThemeOverride>,
    );

    const ivy = UNSAFE_getByType(IvyIcon);
    expect(ivy.props).toMatchObject({
      name: Icon.Safe,
      color: '#3B82F6',
      label: 'Vacation',
      size: Size.avatarSm,
      shape: 'circle',
    });
  });

  it('falls back to type accent when color is empty', () => {
    const account = {
      name: 'Checking',
      accountType: AccountType.ASSET,
      color: '',
      icon: Icon.Wallet,
    };
    const { accentColor } = resolveAccountAppearance(account, mockTheme);

    const { UNSAFE_getByType } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <AccountAvatar account={account} />
      </ThemeOverride>,
    );

    expect(accentColor).toBe(mockTheme.asset);
    expect(UNSAFE_getByType(IvyIcon).props).toMatchObject({
      color: accentColor,
      name: getAccountIcon(account),
    });
  });

  it('resolves invalid stored icons via getAccountIcon fallback', () => {
    const account = {
      name: 'Groceries',
      accountType: AccountType.EXPENSE,
      color: '#EF4444',
      icon: 'not-an-icon',
    };

    const { UNSAFE_getByType } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <AccountAvatar account={account} />
      </ThemeOverride>,
    );

    expect(getAccountIcon(account)).toBe(Icon.Tag);
    expect(UNSAFE_getByType(IvyIcon).props.name).toBe(Icon.Tag);
  });

  it('uses contrast-aware glyph ink on the accent fill', () => {
    const account = {
      name: 'Savings',
      accountType: AccountType.ASSET,
      color: '#1E3A8A',
      icon: Icon.Safe,
    };

    const { UNSAFE_getAllByType } = render(
      <ThemeOverride mode="light" themeId={ThemeIds.DEEP_SPACE}>
        <AccountAvatar account={account} />
      </ThemeOverride>,
    );

    const [glyph] = UNSAFE_getAllByType(AppIcon);
    const fill = '#1E3A8A';
    expect(
      getContrastRatio(getLuminance(glyph.props.color), getLuminance(fill)),
    ).toBeGreaterThanOrEqual(4.5);
  });
});
