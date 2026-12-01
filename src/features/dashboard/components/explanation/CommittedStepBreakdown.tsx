import { AccountAvatar } from '@/src/components/accounts/AccountAvatar';
import { Icon, AppText } from '@/src/components/core';
import { Size, Spacing } from '@/src/constants';
import { useDashboardFeatureActions } from '@/src/features/dashboard/hooks/useDashboardFeatureActions';
import { SafeToSpendViewModel } from '@/src/features/dashboard/types/SafeToSpendViewModel';
import { useTheme } from '@/src/hooks/use-theme';
import { AccountType } from '@/src/types/enums';
import { StyleSheet, View } from 'react-native';
import { signPrefix } from '@/src/domain/accounting/presentationPolicy';
import { BreakdownDetailRow } from './BreakdownDetailRow';

interface CommittedStepBreakdownProps {
  committed: SafeToSpendViewModel['committed'];
  labels: SafeToSpendViewModel['labels'];
  firstMajorInflowDay: number | null;
  currencyCode: string;
  formatSts: (amount: number, currency: string, options?: { prefix?: string }) => string;
}

export const CommittedStepBreakdown = ({
  committed,
  labels,
  firstMajorInflowDay,
  currencyCode,
  formatSts,
}: CommittedStepBreakdownProps) => {
  const { theme } = useTheme();
  const { openPlannedPayment } = useDashboardFeatureActions();

  const activeCommitted =
    committed?.filter(acc => acc.amount !== 0).sort((a, b) => b.amount - a.amount) ?? [];

  return (
    <View style={styles.container}>
      {activeCommitted.map((acc, i) => (
        <View key={i} style={styles.accountGroup}>
          <View style={styles.accountHeader}>
            <View style={styles.accountTitle}>
              <AccountAvatar
                account={{
                  name: acc.accountName,
                  accountType: AccountType.ASSET,
                  color: null,
                  icon: null,
                }}
                size={Size.iconXs}
              />
              <AppText variant="caption" weight="bold">
                {acc.accountName}
              </AppText>
            </View>
            <AppText variant="caption" weight="bold" color="warning" tabular>
              {formatSts(acc.amount, currencyCode, { prefix: signPrefix(-1) })}
            </AppText>
          </View>
          <View style={styles.detailsList}>
            {acc.details
              .filter(det => det.amount !== 0)
              .map((det, di) => {
                const isPostIncome =
                  firstMajorInflowDay !== null &&
                  det.dayOffset !== undefined &&
                  det.dayOffset >= firstMajorInflowDay;
                const detailTypeLabel =
                  det.type === 'BUDGET'
                    ? 'Budget'
                    : det.type === 'PLANNED_PAYMENT'
                      ? 'Scheduled Bill'
                      : 'Transfer';

                return (
                  <BreakdownDetailRow
                    key={di}
                    layout="committed"
                    title={det.name}
                    metadata={
                      det.dayOffset !== undefined
                        ? `Day ${det.dayOffset} • ${detailTypeLabel}`
                        : detailTypeLabel
                    }
                    icon={
                      det.type === 'BUDGET'
                        ? Icon.PieChart
                        : det.type === 'PLANNED_PAYMENT'
                          ? Icon.Calendar
                          : Icon.Refresh
                    }
                    iconColor={theme.textSecondary}
                    statusLabel={isPostIncome ? `• ${labels.waitingForIncome}` : undefined}
                    onPress={
                      det.type === 'PLANNED_PAYMENT'
                        ? () => openPlannedPayment(det.id, 'committed_breakdown')
                        : undefined
                    }
                    amount={
                      <AppText variant="caption" color="secondary" tabular>
                        {formatSts(det.amount, currencyCode)}
                      </AppText>
                    }
                  />
                );
              })}
          </View>
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: Spacing.md,
  },
  accountGroup: {
    gap: Spacing.xs,
  },
  accountHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  accountTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    flex: 1,
    minWidth: 0,
    paddingRight: Spacing.sm,
  },
  detailsList: {
    gap: Spacing.sm,
    paddingLeft: Spacing.sm,
  },
});
