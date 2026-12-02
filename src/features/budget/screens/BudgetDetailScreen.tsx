import { DetailHeaderMenuActions } from '@/src/components/shared/DetailHeaderMenuActions';
import { buildDetailNavChrome } from '@/src/components/layout/buildDetailNavChrome';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { BudgetDetailView } from '@/src/features/budget/components/BudgetDetailView';
import { useBudgetDetailViewModel } from '@/src/features/budget/hooks/useBudgetDetailViewModel';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useMemo } from 'react';

function BudgetDetailScreenInner() {
  const { copyTone } = useCopyTone();
  const vm = useBudgetDetailViewModel();
  const { commitmentsRedesign: strings, budget: budgetCopy } = getCopyCatalog(copyTone).ui;
  const chrome = useMemo<ScreenNavChrome>(() => {
    const phase = vm.isLoading ? 'loading' : vm.isMissing ? 'missing' : 'ready';
    return {
      ...buildDetailNavChrome({
        phase,
        readyTitle: vm.budget?.name ?? budgetCopy.details.screenTitle,
        loadingTitle: budgetCopy.details.screenTitle,
        onBack: AppNavigation.back,
        headerActions: (
          <DetailHeaderMenuActions
            actions={[
              { label: strings.edit, onPress: vm.handleEdit, testID: 'edit-button' },
              {
                label: strings.delete,
                onPress: vm.handleDelete,
                destructive: true,
                testID: 'delete-button',
              },
            ]}
          />
        ),
        fab: {
          onPress: vm.onAddExpense,
          label: strings.expenseAction,
          accessibilityLabel: strings.addExpense,
        },
      }),
      selection: phase === 'ready' ? vm.selectionChrome : undefined,
    };
  }, [
    vm.isLoading,
    vm.isMissing,
    vm.budget?.name,
    vm.handleEdit,
    vm.handleDelete,
    vm.onAddExpense,
    vm.selectionChrome,
    strings,
    budgetCopy,
  ]);
  return <BudgetDetailView {...vm} chrome={chrome} />;
}
export const BudgetDetailScreen = withPrivacyScope(BudgetDetailScreenInner);
