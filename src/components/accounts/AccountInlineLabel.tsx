import { useTheme } from '@/src/hooks/use-theme';
import { AppText } from '@/src/components/core';
import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { AccountCategoryPill } from '@/src/components/accounts/AccountCategoryPill';
import { ArchivedAccountIndicator } from '@/src/components/accounts/ArchivedAccountIndicator';
import { isAccountArchived } from '@/src/domain/accounts/accountArchive';
import { Shape, Size, Spacing } from '@/src/constants';
import {
  getAccountTypeVariant,
  resolveAccountAppearance,
} from '@/src/design-system/accountPresentation';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

type TextVariant = 'body' | 'caption' | 'subheading';
type TextWeight = 'regular' | 'medium' | 'semibold' | 'bold';

interface AccountInlineLabelProps {
  account?: {
    name: string;
    accountType: string;
    color?: string | null;
    icon?: string | null;
    archivedAt?: Date | number | null;
  } | null;
  placeholder?: string;
  variant?: TextVariant;
  weight?: TextWeight;
  numberOfLines?: number;
  /** Size of the category pill. */
  pillSize?: 'sm' | 'md';
  /** Identity marker shown before the name. Defaults to the account icon avatar. */
  marker?: 'icon' | 'type' | 'none';
  /**
   * @deprecated Use `marker` instead.
   * `true` maps to `marker="icon"`, `false` to `marker="type"`. An explicit
   * `marker` always wins. Omitted means the default icon marker.
   */
  showIcon?: boolean;
  /** Match the tinted, single-line account segment used in transaction flows. */
  appearance?: 'inline' | 'transactionFlow';
  /** Override the text color (defaults to the account accent color). */
  textColor?: string;
  /** Optional pre-resolved colors to avoid re-computing hook values. */
  colors?: {
    accentColor: string;
    categoryColor: string;
  };
}

/**
 * Compact inline display of an account: [Avatar|CategoryPill|nothing] [ArchivedBadge?] [Name].
 * Resolves accent and category colors internally so callers don't need to.
 *
 * Identity defaults to the account's own icon + colour (`AccountAvatar`); callers
 * that still need category scanning can opt into `marker="type"`.
 */
export function AccountInlineLabel({
  account,
  placeholder,
  variant = 'body',
  weight = 'medium',
  numberOfLines = 1,
  pillSize = 'md',
  marker,
  showIcon,
  appearance = 'inline',
  textColor,
  colors,
}: AccountInlineLabelProps) {
  const { theme, getVariantColors } = useTheme();
  const fallbackColors = useMemo(
    () => resolveAccountAppearance(account ?? { accountType: '' }, theme),
    [account, theme],
  );

  if (!account) {
    return (
      <AppText
        variant={variant}
        weight={weight}
        numberOfLines={numberOfLines}
        style={{ color: textColor ?? theme.textTertiary, flexShrink: 1 }}
      >
        {placeholder ?? ''}
      </AppText>
    );
  }

  const categoryColor = colors?.categoryColor ?? fallbackColors.categoryColor;
  const flowBackground =
    appearance === 'transactionFlow'
      ? getVariantColors(getAccountTypeVariant(account.accountType)).light
      : undefined;
  const flowColors = flowBackground
    ? resolveAccountAppearance(account, theme, flowBackground)
    : undefined;
  const accentColor =
    textColor ?? flowColors?.accentColor ?? colors?.accentColor ?? fallbackColors.accentColor;
  const archived = isAccountArchived(account);
  const resolvedMarker: 'icon' | 'type' | 'none' = marker ?? (showIcon === false ? 'type' : 'icon');

  return (
    <View
      testID={appearance === 'transactionFlow' ? 'account-flow-label' : undefined}
      style={[
        styles.row,
        appearance === 'transactionFlow' && [styles.flowLabel, { backgroundColor: flowBackground }],
      ]}
    >
      {resolvedMarker === 'icon' ? (
        <AccountAvatar account={account} size={Size.iconXs} />
      ) : resolvedMarker === 'type' ? (
        <AccountCategoryPill color={categoryColor} size={pillSize} />
      ) : null}
      {archived ? <ArchivedAccountIndicator emphasized /> : null}
      <AppText
        variant={variant}
        weight={weight}
        numberOfLines={numberOfLines}
        style={{ color: textColor ?? accentColor, flexShrink: 1 }}
      >
        {account.name}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  flowLabel: {
    alignSelf: 'flex-start',
    paddingVertical: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    borderRadius: Shape.radius.md,
    borderCurve: 'continuous',
  },
});
