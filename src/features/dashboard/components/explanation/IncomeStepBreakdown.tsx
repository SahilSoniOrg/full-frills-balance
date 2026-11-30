import { Icon, AppText } from '@/src/components/core';
import { Spacing } from '@/src/constants';
import { useDashboardFeatureActions } from '@/src/features/dashboard/hooks/useDashboardFeatureActions';
import { SafeToSpendViewModel } from '@/src/features/dashboard/types/SafeToSpendViewModel';
import { useTheme } from '@/src/hooks/use-theme';
import { StyleSheet, View } from 'react-native';
import { signColorKey, signPrefix } from '@/src/domain/accounting/presentationPolicy';
import { BreakdownDetailRow } from './BreakdownDetailRow';

interface IncomeStepBreakdownProps {
  income: SafeToSpendViewModel['income'];
  labels: SafeToSpendViewModel['labels'];
  currencyCode: string;
  formatSts: (amount: number, currency: string, options?: { prefix?: string }) => string;
}

export const IncomeStepBreakdown = ({
  income,
  labels,
  currencyCode,
  formatSts,
}: IncomeStepBreakdownProps) => {
  const { theme } = useTheme();
  const { openPlannedPayment } = useDashboardFeatureActions();

  const activeIncome = income?.filter(inc => inc.amount !== 0) ?? [];

  return (
    <View style={styles.container}>
      {activeIncome.length > 0 ? (
        activeIncome.map((inc, i) => (
          <BreakdownDetailRow
            key={i}
            layout="income"
            title={inc.name}
            metadata={`Day ${inc.dayOffset} • ${inc.type === 'PLANNED_PAYMENT' ? 'Scheduled Income' : 'Transfer'}`}
            icon={inc.type === 'PLANNED_PAYMENT' ? Icon.Calendar : Icon.Refresh}
            iconColor={theme.income}
            onPress={
              inc.type === 'PLANNED_PAYMENT'
                ? () => openPlannedPayment(inc.id, 'income_breakdown')
                : undefined
            }
            amount={
              <AppText variant="caption" weight="bold" color={signColorKey(1)} tabular>
                {formatSts(inc.amount, currencyCode, { prefix: signPrefix(1) })}
              </AppText>
            }
          />
        ))
      ) : (
        <AppText variant="caption" color="secondary" italic>
          {labels.noFutureIncome}
        </AppText>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: Spacing.sm,
  },
});
