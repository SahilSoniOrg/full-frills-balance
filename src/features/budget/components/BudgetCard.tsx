import { FitText } from '@/src/components/shared/FitText';
import { useMoneyFormat } from '@/src/components/shared/moneyFormat';
import {
  AppButton,
  AppIcon,
  AppCard,
  Icon,
  PressScaleTouchable,
  AppText,
} from '@/src/components/core';
import { AppConfig, Size, Spacing, Typography } from '@/src/constants';
import { LIST_ROW_MAX_PRESS_TRAVEL } from '@/src/constants/gesture-constants';
import { Stack, Inline } from '@/src/design-system';
import { useEffectivePrivacyMode } from '@/src/contexts/PrivacyScope';
import { presentBudgetUsage } from '../helpers/budgetCardPresentation';
import { presentBudgetPeriod } from '../helpers/budgetDetailPresentation';
import { useCalendarDay } from '@/src/hooks/useCalendarDay';
import { getBudgetCurrentPeriod } from '@/src/services/budget/BudgetPeriodUtils';
import { BudgetItem } from '../types';
import { BudgetProgressBar } from '@/src/components/budget/BudgetProgressBar';
import { View } from 'react-native';
import { AccountInlineLabel } from '@/src/components/accounts/AccountInlineLabel';
import { showIncompleteFxDetails } from '@/src/services/currency/incompleteFxDetails';
import { formatRecurrence } from '@/src/components/shared/recurrenceLabels';
import type { BudgetStatus } from '../helpers/budgetCardPresentation';
import { statusTone } from '@/src/domain/accounting/presentationPolicy';

function statusIcon(status: BudgetStatus) {
  switch (status) {
    case 'over':
      return Icon.TrendingUp;
    case 'nearLimit':
    case 'aheadOfPace':
      return Icon.Alert;
    default:
      return Icon.Activity;
  }
}

export function BudgetCard({
  item,
  onPress,
}: {
  item: BudgetItem;
  onPress: (item: BudgetItem) => void;
}) {
  const { budget, usage } = item;
  const strings = AppConfig.strings.commitmentsRedesign;
  const today = useCalendarDay();
  const period = presentBudgetPeriod(getBudgetCurrentPeriod(budget, today), usage, today);
  const vm = presentBudgetUsage(usage, period.elapsedShare);
  const formatMoney = useMoneyFormat({ style: 'compact' });
  const privateMode = useEffectivePrivacyMode();
  const headline = `${usage.hasUnvaluedEntries ? '≈ ' : ''}${vm.isOver ? strings.over(formatMoney(Math.abs(usage.remaining), budget.currencyCode)) : strings.left(formatMoney(usage.remaining, budget.currencyCode))}`;
  const spentAmount = formatMoney(usage.spent, budget.currencyCode);
  const spent = strings.spent(spentAmount);
  const limit = strings.ofLimit(formatMoney(usage.budgetAmount, budget.currencyCode));
  const paceLabel = strings.paceAccessibility(
    vm.statusBadge.text,
    privateMode ? AppConfig.privacyMask : `${Math.round(usage.usagePercent * 100)}%`,
    `${Math.round(period.elapsedShare * 100)}%`,
  );
  const fxMessage = strings.missingFx(
    usage.unvaluedEntryCount ?? 1,
    (usage.unvaluedCurrencyCounts ?? [])
      .map(value => value.currencyCode)
      .filter(Boolean)
      .join(', '),
  );
  const statusColor =
    vm.status === 'nearLimit' || vm.status === 'aheadOfPace'
      ? 'warning'
      : vm.status === 'over'
        ? 'error'
        : 'secondary';
  const hasSpent = usage.spent > 0;
  const statusDisplay =
    vm.status === 'over'
      ? privateMode
        ? AppConfig.privacyMask
        : `${Math.round(Math.max(0, usage.usagePercent - 1) * 100)}%`
      : `${formatMoney(period.dailyRemaining ?? 0, budget.currencyCode)}/day`;
  // A chip repeating the budget's own title adds nothing.
  const chipAccounts = item.scopeAccounts.filter(account => account?.name !== budget.name);
  const isMonthly =
    (!budget.intervalType || budget.intervalType === 'MONTHLY') && (budget.intervalN || 1) === 1;
  return (
    <AppCard
      overflow="visible"
      elevation="none"
      padding="md"
      radius="lg"
      background="surface"
      style={{ marginBottom: Spacing.sm }}
    >
      <PressScaleTouchable
        onPress={() => onPress(item)}
        maxPressTravel={LIST_ROW_MAX_PRESS_TRAVEL}
        accessibilityRole="button"
        accessibilityLabel={`${strings.remainingAccessibility(budget.name, headline, spent, limit, paceLabel)}. ${strings.categorySummary(item.scopeAccounts.map(account => account?.name ?? strings.unavailableCategory).join(', '))}`}
        accessibilityHint={strings.opensBudget}
      >
        <Stack gap="sm">
          <Inline justify="space-between" align="flex-start" gap="sm" flexWrap="wrap">
            <Stack gap="xs" flexGrow={1} flexBasis={120}>
              <AppText variant="body" weight="semibold">
                {budget.name}
              </AppText>
              <Inline gap="xs" flexWrap="wrap" align="center">
                {chipAccounts.slice(0, 2).map((account, index) => (
                  <View key={account?.id ?? index} style={{ maxWidth: '100%' }}>
                    <AccountInlineLabel
                      account={account}
                      placeholder={strings.unavailableCategory}
                      variant="caption"
                      showIcon
                    />
                  </View>
                ))}
                {chipAccounts.length > 2 && (
                  <Inline gap="xs" align="center">
                    <AppIcon name={Icon.FolderOpen} size={Size.iconXs} color="textSecondary" />
                    <AppText variant="caption" color="secondary">
                      +{chipAccounts.length - 2}
                    </AppText>
                  </Inline>
                )}
              </Inline>
              {!isMonthly && (
                <Inline gap="xs" align="center">
                  <AppIcon name={Icon.Repeat} size={Size.iconXs} color="textSecondary" />
                  <AppText variant="caption" color="secondary" numberOfLines={1}>
                    {formatRecurrence(budget)}
                  </AppText>
                </Inline>
              )}
            </Stack>
            <FitText
              variant="heading"
              tabular
              maxFontSize={Typography.roles.heading.fontSize}
              minFontSize={Typography.sizes.xs}
              lineHeightRatio={
                Typography.roles.heading.lineHeight / Typography.roles.heading.fontSize
              }
              hug
              align="right"
              containerStyle={{ marginLeft: 'auto' }}
              color={vm.isOver ? statusTone('overBudget') : 'text'}
            >
              {headline}
            </FitText>
          </Inline>
          <BudgetProgressBar
            progress={usage.usagePercent * 100}
            statusColor={vm.statusColor}
            elapsedShare={period.elapsedShare}
            accessibilityLabel={paceLabel}
          />
          {(hasSpent || usage.hasUnvaluedEntries) && (
            <Inline justify="space-between" align="center" gap="sm" flexWrap="wrap">
              <AppText variant="caption" color="secondary" tabular testID="budget-card-spent">
                {`${spent} ${limit}`}
              </AppText>
              {hasSpent && !usage.hasUnvaluedEntries && (
                <Inline gap="xs" align="center">
                  <AppIcon name={statusIcon(vm.status)} size={Size.iconXs} color={statusColor} />
                  <AppText variant="caption" color={statusColor} tabular>
                    {statusDisplay}
                  </AppText>
                </Inline>
              )}
            </Inline>
          )}
        </Stack>
      </PressScaleTouchable>
      {usage.hasUnvaluedEntries && (
        <AppButton
          variant="ghost"
          accessibilityRole="button"
          accessibilityLabel={strings.fixFx(fxMessage)}
          buttonStyle={{ minHeight: Size.touchTarget, paddingHorizontal: 0 }}
          onPress={() =>
            showIncompleteFxDetails({
              context: 'budget',
              currencyCode: budget.currencyCode,
              missingRateQuotes: usage.missingRateQuotes,
            })
          }
        >
          <Inline gap="xs" align="center">
            <AppIcon name={Icon.Alert} size={Size.iconXs} color="warning" />
            <AppText variant="caption" color="warning" numberOfLines={2} style={{ flexShrink: 1 }}>
              {strings.fixFx(fxMessage)}
            </AppText>
          </Inline>
        </AppButton>
      )}
    </AppCard>
  );
}
