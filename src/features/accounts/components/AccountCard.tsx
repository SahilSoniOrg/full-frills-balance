import { FitText } from '@/src/components/shared/FitText';
import { ColorKey } from '@/src/constants/design-tokens';
import {
  LIST_ROW_MAX_PRESS_TRAVEL,
  LIST_SELECTION_LONG_PRESS_MS,
} from '@/src/constants/gesture-constants';
import { useMoneyFormat } from '@/src/components/shared/moneyFormat';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import {
  Icon,
  AppCard,
  AppIcon,
  IconButton,
  IvyIcon,
  PressScaleTouchable,
  AppText,
} from '@/src/components/core';
import { disclosureChevronIcon } from '@/src/components/core/DisclosureChevron';
import { ArchivedAccountIndicator } from '@/src/components/accounts/ArchivedAccountIndicator';
import { AppConfig, BorderWidth, Opacity, Shape, Size, Spacing, Typography } from '@/src/constants';
import { Box, Stack, Inline } from '@/src/design-system';
import { AccountId } from '@/src/types/ids';

import { getAccountStatsConfig } from '@/src/features/accounts/helpers/accountFlowLabels';
import { AccountCardViewModel } from '@/src/features/accounts/utils/transformAccounts';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { useTheme } from '@/src/hooks/use-theme';
import { formatRelativeReconciledDate } from '@/src/utils/dateFormatting';
import React, { useMemo, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { MotiView } from 'moti';
import { usePressScale } from '@/src/components/core/PressScaleTouchable';
import { withOpacity } from '@/src/design-system/colorMath';

interface AccountCardProps {
  account: AccountCardViewModel;
  displayName?: string;
  isLoading?: boolean;
  onPress: (id: AccountId) => void;
  onLongPress?: (account: AccountCardViewModel) => void;
  onActionPress?: (account: AccountCardViewModel) => void;
  onCollapse?: (id: AccountId) => void;
  dividerColor: ColorKey;
  surfaceColor: ColorKey;
  isSelected?: boolean;
  isSelectionModeActive?: boolean;
}

function AccountCardBase({
  account,
  displayName = account.name,
  isLoading = false,
  onPress,
  onLongPress,
  onActionPress,
  onCollapse,
  dividerColor,
  surfaceColor,
  isSelected = false,
  isSelectionModeActive = false,
}: AccountCardProps) {
  const { theme } = useTheme();
  const { copyTone } = useCopyTone();
  const [isPressed, setIsPressed] = useState(false);
  const cardMotion = usePressScale('subtle');
  const { resolvedHourCycle } = useHourCyclePrefs();
  const formatMoney = useMoneyFormat({ loading: isLoading });
  const workplaceCurrencyCode = account.workplaceCurrencyCode ?? account.currencyCode;
  // The account color owns the card surface, so this contrast color is derived
  // from the account surface rather than the category marker.
  const resolvedTextColor = account.textColor;

  const stats = getAccountStatsConfig(
    account.accountType,
    account.monthlyIncome,
    account.monthlyExpenses,
  );

  const categoryIconBg = account.categoryIconBg || withOpacity(account.categoryColor, Opacity.soft);

  const reconciledDateText = useMemo(() => {
    void copyTone;
    return account.reconciledAt
      ? formatRelativeReconciledDate(account.reconciledAt, resolvedHourCycle)
      : null;
  }, [account.reconciledAt, resolvedHourCycle, copyTone]);

  // Card body press vs IconButton must stay siblings: RN-web maps
  // accessibilityRole="button" to a real <button>, and nested buttons hydrate badly.
  const openAccount = () => {
    Keyboard.dismiss();
    onPress(account.id);
  };
  const selectAccount = onLongPress
    ? () => {
        Keyboard.dismiss();
        onLongPress(account);
      }
    : undefined;
  const cardAccessibilityLabel = [
    displayName,
    `level ${Math.max(account.depth, 0) + 1}`,
    `balance ${formatMoney(account.balance, account.currencyCode)}`,
    account.workplaceBalance !== undefined && account.currencyCode !== workplaceCurrencyCode
      ? `approximately ${formatMoney(account.workplaceBalance, workplaceCurrencyCode)}`
      : null,
    account.isArchived ? 'Archived' : null,
    reconciledDateText
      ? `${AppConfig.strings.accounts.reconciliation.verifiedThroughLabel} ${reconciledDateText}`
      : null,
  ]
    .filter(Boolean)
    .join(', ');

  const cardPressProps = {
    onPress: openAccount,
    maxPressTravel: LIST_ROW_MAX_PRESS_TRAVEL,
    onLongPress: selectAccount,
    delayLongPress: LIST_SELECTION_LONG_PRESS_MS,
    pressScale: 'none' as const,
    activeOpacity: 1,
    onPressIn: () => {
      setIsPressed(true);
      cardMotion.handlePressIn();
    },
    onPressOut: () => {
      setIsPressed(false);
      cardMotion.handlePressOut();
    },
  };

  return (
    <MotiView
      animate={{ ...cardMotion.animate, opacity: isPressed ? Opacity.heavy : 1 }}
      transition={cardMotion.transition}
    >
      <View
        style={[
          styles.touchableWrapper,
          {
            marginBottom: Spacing.md,
            marginLeft: Math.max(account.depth, 0) * Spacing.sm,
            opacity: account.isArchived ? Opacity.medium : account.depth > 0 ? 0.9 : 1,
          },
        ]}
      >
        <AppCard
          testID="account-card"
          elevation="sm"
          padding="none"
          radius="xxl"
          background={surfaceColor}
          style={styles.cardContainer}
        >
          <Box
            testID="account-card-primary-panel"
            unsafe_backgroundRaw={account.accountColor}
            paddingHorizontal="lg"
            paddingTop="md"
            paddingBottom="sm"
            style={{ position: 'relative', overflow: 'hidden' }}
          >
            <Stack gap="sm">
              <Inline align="center" justify="space-between">
                <PressScaleTouchable
                  {...cardPressProps}
                  testID="account-card-open"
                  accessibilityRole="button"
                  accessibilityLabel={cardAccessibilityLabel}
                  accessibilityState={{ selected: isSelected }}
                  style={styles.cardPressFill}
                >
                  <Inline gap="sm" align="center" style={{ minWidth: 0 }}>
                    <View
                      style={[
                        styles.categoryIconFrame,
                        {
                          borderColor: account.categoryColor,
                          backgroundColor: categoryIconBg,
                        },
                      ]}
                    >
                      <View style={styles.identityIcon}>
                        {isSelectionModeActive || isSelected ? (
                          <View
                            testID="account-card-selection-indicator"
                            accessibilityRole="checkbox"
                            accessibilityLabel={`${displayName} selected`}
                            accessibilityState={{ checked: isSelected }}
                          >
                            <SelectionIndicator
                              selected={isSelected}
                              borderColor={resolvedTextColor}
                            />
                          </View>
                        ) : (
                          <IvyIcon
                            name={account.icon}
                            label={displayName}
                            color={account.textColor}
                            iconColor={account.textColor}
                            style={{ backgroundColor: 'transparent' }}
                            size={Size.avatarSm}
                          />
                        )}
                      </View>
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <AppText variant="body" weight="bold" style={{ color: resolvedTextColor }}>
                        {displayName}
                      </AppText>
                      {account.parentName ? (
                        <AppText
                          variant="caption"
                          style={{ color: withOpacity(resolvedTextColor, Opacity.heavy) }}
                        >
                          in {account.parentName}
                        </AppText>
                      ) : null}
                    </View>
                    {account.isArchived ? <ArchivedAccountIndicator /> : null}
                  </Inline>
                </PressScaleTouchable>

                <Inline gap="xs" align="center" testID="account-card-header-actions">
                  {reconciledDateText && (
                    <View
                      testID="account-card-reconciled-badge"
                      style={[
                        styles.reconciledBadge,
                        { backgroundColor: withOpacity(theme.pureInverse, Opacity.soft) },
                      ]}
                    >
                      <AppIcon
                        name={Icon.ShieldCheck}
                        color={resolvedTextColor}
                        size={Size.iconXs}
                      />
                      <AppText
                        variant="caption"
                        style={{
                          opacity: Opacity.heavy,
                          color: resolvedTextColor,
                          fontSize: Typography.sizes.xs,
                          lineHeight: 12,
                        }}
                      >
                        {reconciledDateText}
                      </AppText>
                    </View>
                  )}
                  {account.hasChildren && (
                    <IconButton
                      name={disclosureChevronIcon(account.isExpanded, 'vertical', Icon.Hierarchy)}
                      size={Size.iconSm}
                      style={styles.actionButton}
                      variant="clear"
                      onPress={() => onCollapse?.(account.id)}
                      iconColor={resolvedTextColor}
                      accessibilityLabel={
                        account.isExpanded
                          ? `Collapse sub-accounts for ${displayName}`
                          : `Expand sub-accounts for ${displayName}`
                      }
                      accessibilityState={{ expanded: account.isExpanded }}
                    />
                  )}
                </Inline>
              </Inline>

              <PressScaleTouchable {...cardPressProps} accessible={false} focusable={false}>
                <Inline
                  testID="account-card-amount-row"
                  align="center"
                  style={[styles.amountRow, onActionPress && styles.amountWithActions]}
                >
                  <Stack align="center" justify="center" gap="xs" flex={1} style={{ minWidth: 0 }}>
                    <FitText
                      variant="title"
                      fontRole="numeric"
                      weight="semibold"
                      tabular
                      align="center"
                      maxFontSize={Typography.roles.title.fontSize}
                      minFontSize={Typography.sizes.xl}
                      lineHeightRatio={
                        Typography.roles.title.lineHeight / Typography.roles.title.fontSize
                      }
                      style={{ color: resolvedTextColor }}
                    >
                      {formatMoney(account.balance, account.currencyCode)}
                    </FitText>
                    {account.workplaceBalance !== undefined &&
                      account.currencyCode !== workplaceCurrencyCode && (
                        <AppText
                          variant="bodySmall"
                          weight="medium"
                          style={{ color: resolvedTextColor }}
                        >
                          ≈ {formatMoney(account.workplaceBalance, workplaceCurrencyCode)}
                        </AppText>
                      )}
                  </Stack>
                </Inline>
              </PressScaleTouchable>
            </Stack>
            {onActionPress && !isSelectionModeActive ? (
              <View
                testID="account-card-amount-actions"
                style={[styles.actionButton, styles.overflowAction]}
              >
                <IconButton
                  name={Icon.More}
                  size={Size.iconSm}
                  style={styles.actionButton}
                  variant="clear"
                  onPress={() => onActionPress(account)}
                  iconColor={resolvedTextColor}
                  accessibilityLabel={`Actions for ${displayName}`}
                />
              </View>
            ) : null}
          </Box>

          {account.showMonthlyStats && (
            <PressScaleTouchable {...cardPressProps} accessible={false} focusable={false}>
              <Inline
                paddingHorizontal="lg"
                paddingVertical="sm"
                align="center"
                justify="space-between"
              >
                <Stack align="center" flex={1}>
                  <AppText
                    variant="caption"
                    weight="medium"
                    color="secondary"
                    style={{ marginBottom: Spacing.xs }}
                  >
                    {stats.leftLabel}
                  </AppText>
                  <AppText variant="bodySmall" weight="semibold">
                    {formatMoney(stats.leftAmount, account.currencyCode)}
                  </AppText>
                </Stack>

                <Box width={BorderWidth.thin} height={Size.md} background={dividerColor} />

                <Stack align="center" flex={1}>
                  <AppText
                    variant="caption"
                    weight="medium"
                    color="secondary"
                    style={{ marginBottom: Spacing.xs }}
                  >
                    {stats.rightLabel}
                  </AppText>
                  <AppText variant="bodySmall" weight="semibold">
                    {formatMoney(stats.rightAmount, account.currencyCode)}
                  </AppText>
                </Stack>
              </Inline>
            </PressScaleTouchable>
          )}
          {isSelected ? (
            <View
              testID="account-card-selection-outline"
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.selectionOutline, { borderColor: theme.primary }]}
            />
          ) : null}
        </AppCard>
      </View>
    </MotiView>
  );
}

const styles = StyleSheet.create({
  touchableWrapper: {
    alignSelf: 'stretch',
  },
  cardPressFill: {
    flex: 1,
    minWidth: 0,
  },
  cardContainer: {
    overflow: 'hidden',
  },
  categoryIconFrame: {
    padding: Spacing.xs,
    borderWidth: BorderWidth.medium,
    borderRadius: Shape.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  identityIcon: {
    width: Size.avatarSm,
    height: Size.avatarSm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectionOutline: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderWidth: BorderWidth.medium,
    borderRadius: Shape.radius.xxl,
    borderCurve: 'continuous',
    zIndex: 10,
  },
  actionButton: {
    width: Size.touchTarget,
    height: Size.touchTarget,
  },
  amountRow: {
    width: '100%',
  },
  amountWithActions: {
    minHeight: Size.touchTarget,
    paddingHorizontal: Size.touchTarget,
  },
  overflowAction: {
    position: 'absolute',
    right: Spacing.xs,
    bottom: Spacing.xs,
  },
  reconciledBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Shape.radius.sm,
  },
});

export const AccountCard = React.memo(AccountCardBase);
