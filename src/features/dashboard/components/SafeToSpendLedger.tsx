import { useStsMoneyFormat } from '@/src/components/shared/moneyFormat';
import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import {
  Icon,
  AppIcon,
  AppText,
  Badge,
  IconName,
  PressScaleTouchable,
} from '@/src/components/core';
import { AppConfig, Opacity, Shape, Size, Spacing } from '@/src/constants';
import { withOpacity } from '@/src/design-system/colorMath';
import { formatAccountSubtypeLabel } from '@/src/types/accountSubtype';
import { Stack } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import { useDashboardFeatureActions } from '@/src/features/dashboard/hooks/useDashboardFeatureActions';
import { AccountSimulationSummary } from '@/src/services/simulation/types';
import { AccountSubtype, AccountType } from '@/src/types/enums';
import { StyleSheet, View } from 'react-native';
import { SafeToSpendLabels } from '../types/SafeToSpendViewModel';
import { signPrefix, statusTone } from '@/src/domain/accounting/presentationPolicy';

interface SafeToSpendLedgerProps {
  labels: SafeToSpendLabels;
  currencyCode: string;
  isLoading?: boolean;
  liquidAssetSubtypes: AccountSubtype[];
  accountSummaries?: AccountSimulationSummary[];
}

type AccountUsageDetail = NonNullable<AccountSimulationSummary['usageDetails']>;
type AccountUsageDetailItem =
  AccountUsageDetail['topInflows'][number] | AccountUsageDetail['topOutflows'][number];
type UsageDetailDirection = 'inflow' | 'outflow';

export const SafeToSpendLedger = ({
  labels,
  currencyCode,
  isLoading = false,
  liquidAssetSubtypes,
  accountSummaries,
}: SafeToSpendLedgerProps) => {
  const { theme } = useTheme();
  const formatSts = useStsMoneyFormat(isLoading);
  const { openAccount, openPlannedPayment } = useDashboardFeatureActions();

  const renderUsageDetailRow = (
    item: AccountUsageDetailItem,
    direction: UsageDetailDirection,
    index: number,
  ) => {
    const isOutflow = direction === 'outflow';
    const plannedPaymentId = isOutflow && item.source === 'PLANNED_PAYMENT' ? item.id : undefined;
    let icon: IconName = isOutflow ? Icon.ArrowDown : Icon.TrendingUp;
    if (isOutflow && item.source === 'BUDGET') icon = Icon.PieChart;
    else if (isOutflow && item.source === 'PLANNED_PAYMENT') icon = Icon.Calendar;
    else if (isOutflow && item.source === 'LIABILITY') icon = Icon.CreditCard;

    const leftContent = (
      <>
        <AppIcon name={icon} size={12} color={theme.textSecondary} strokeWidth={1.5} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppText variant="caption" color="secondary" numberOfLines={1}>
            {item.name}
          </AppText>
          {plannedPaymentId && (
            <AppIcon name={Icon.ChevronRight} size={12} color={theme.textSecondary} />
          )}
          {item.isPostIncome && (
            <AppText variant="caption" color="primary" weight="bold">
              {isOutflow ? '(Post-payday)' : '(Payday)'}
            </AppText>
          )}
        </View>
      </>
    );

    const leftStyle = {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 10,
      flex: 1,
    };

    return (
      <View
        key={`${direction}-${index}`}
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        {isOutflow ? (
          <PressScaleTouchable
            style={leftStyle}
            onPress={() => {
              if (plannedPaymentId) openPlannedPayment(plannedPaymentId, 'ledger_usage');
            }}
            disabled={!plannedPaymentId}
            activeOpacity={Opacity.medium}
          >
            {leftContent}
          </PressScaleTouchable>
        ) : (
          <View style={leftStyle}>{leftContent}</View>
        )}
        <AppText variant="caption" color="secondary" tabular>
          {formatSts(item.amount, currencyCode, {
            prefix: signPrefix(isOutflow ? -1 : 1),
          })}
        </AppText>
      </View>
    );
  };

  return (
    <Stack gap="md">
      <Stack gap="sm">
        <AppText variant="overline" color="secondary">
          {labels.categoriesUsed}
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs }}>
          {liquidAssetSubtypes.length > 0 ? (
            liquidAssetSubtypes.map((st, i) => (
              <Badge
                key={i}
                size="sm"
                variant="secondary"
                style={{ backgroundColor: theme.surfaceInset }}
              >
                {formatAccountSubtypeLabel(st)}
              </Badge>
            ))
          ) : (
            <AppText variant="caption" color="secondary" italic>
              {labels.noneDetectedYet}
            </AppText>
          )}
        </View>
      </Stack>

      <View style={{ gap: Spacing.sm, marginTop: Spacing.xs }}>
        <AppText variant="overline" color="secondary">
          {labels.accountsUsed}
        </AppText>
        <View style={{ gap: Spacing.xs }}>
          {(() => {
            const visibleAccounts = (accountSummaries || []).filter(
              acc => acc.startingBalance > 0 || acc.shortfall > 0 || acc.safeToSpend > 0,
            );

            if (visibleAccounts.length === 0) {
              return (
                <AppText variant="caption" color="secondary" italic>
                  {labels.noneDetectedYet}
                </AppText>
              );
            }

            return visibleAccounts.map((acc, i) => {
              const isShortfall = acc.shortfall > 0;
              const displayAmount = isShortfall ? acc.shortfall : acc.safeToSpend;
              const isZero = acc.startingBalance === 0;

              return (
                <View key={i} style={{ gap: Spacing.xs }}>
                  <View
                    style={[
                      styles.breakdownRow,
                      {
                        // errorLight is a token tint that keeps red and secondary text >= 4.5:1.
                        backgroundColor: isShortfall
                          ? theme.errorLight
                          : withOpacity(
                              theme.surfaceSecondary,
                              isZero ? Opacity.hover : Opacity.muted,
                            ),
                        paddingHorizontal: Spacing.sm,
                        paddingVertical: Spacing.xs,
                        borderRadius: Shape.radius.sm,
                        opacity: isZero ? Opacity.medium : Opacity.solid,
                        borderLeftWidth: isShortfall ? 2 : 0,
                        borderLeftColor: theme.error,
                      },
                    ]}
                  >
                    <PressScaleTouchable
                      style={{ flex: 1 }}
                      onPress={() => openAccount(acc, currencyCode)}
                      activeOpacity={Opacity.heavy}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <AccountAvatar
                          account={{
                            name: acc.accountName,
                            accountType: AccountType.ASSET,
                            color: acc.color,
                            icon: null,
                          }}
                          size={Size.iconXs}
                        />
                        <AppText variant="caption" weight="bold">
                          {acc.accountName}
                        </AppText>
                        <AppIcon name={Icon.ChevronRight} size={12} color={theme.textSecondary} />
                      </View>
                      <View
                        style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.xs }}
                      >
                        <AppText variant="caption" color="secondary">
                          Current: {formatSts(acc.startingBalance, currencyCode)}
                        </AppText>
                        <AppText
                          variant="caption"
                          color="secondary"
                          style={{ opacity: Opacity.medium }}
                        >
                          •
                        </AppText>
                        <AppText variant="caption" color="secondary">
                          Floor: {formatSts(acc.minBalance, currencyCode)}
                        </AppText>
                      </View>
                    </PressScaleTouchable>
                    <View style={{ alignItems: 'flex-end' }}>
                      <AppText
                        variant="caption"
                        weight="bold"
                        color={isShortfall ? statusTone('shortfall') : 'primary'}
                        tabular
                      >
                        {isShortfall ? signPrefix(-1) : ''}
                        {formatSts(displayAmount, currencyCode)}
                      </AppText>
                      <AppText variant="overline" weight="regular" color="secondary" align="right">
                        {isShortfall
                          ? AppConfig.strings.dashboard.shortfall
                          : AppConfig.strings.dashboard.safeToSpendTitle}
                      </AppText>
                    </View>
                  </View>

                  {/* Usage Details */}
                  {acc.usageDetails &&
                    (acc.usageDetails.totalInflow > 0 || acc.usageDetails.totalOutflow > 0) && (
                      <View
                        style={{
                          paddingLeft: Spacing.md,
                          gap: 5,
                          marginBottom: Spacing.xs,
                          marginTop: 6,
                        }}
                      >
                        {acc.usageDetails.topOutflows.map((item, ii) =>
                          renderUsageDetailRow(item, 'outflow', ii),
                        )}
                        {acc.usageDetails.topInflows.map((item, ii) =>
                          renderUsageDetailRow(item, 'inflow', ii),
                        )}
                      </View>
                    )}
                </View>
              );
            });
          })()}
        </View>
      </View>
    </Stack>
  );
};

const styles = StyleSheet.create({
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
});
