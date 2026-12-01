import { IvyIcon } from '@/src/components/core/IvyIcon';
import { Size } from '@/src/constants';
import { resolveAccountAppearance } from '@/src/design-system/accountPresentation';
import { useTheme } from '@/src/hooks/use-theme';
import { getAccountIcon } from '@/src/utils/accountIcon';
import { View } from 'react-native';

export type AccountAvatarAccount = {
  name: string;
  accountType: string;
  color?: string | null;
  icon?: string | null;
};

export type AccountAvatarProps = {
  account: AccountAvatarAccount;
  size?: number;
  shape?: 'circle' | 'square';
  testID?: string;
};

/** Shared account identity glyph: resolved icon on type-or-custom accent fill. */
export function AccountAvatar({
  account,
  size = Size.avatarSm,
  shape = 'circle',
  testID,
}: AccountAvatarProps) {
  const { theme } = useTheme();
  const { accentColor } = resolveAccountAppearance(account, theme);
  const iconName = getAccountIcon(account);

  const avatar = (
    <IvyIcon name={iconName} label={account.name} color={accentColor} size={size} shape={shape} />
  );

  if (!testID) {
    return avatar;
  }

  return <View testID={testID}>{avatar}</View>;
}
