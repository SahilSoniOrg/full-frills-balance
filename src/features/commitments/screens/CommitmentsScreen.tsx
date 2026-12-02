import { useMemo } from 'react';
import { ScreenWithChrome } from '@/src/components/layout';
import { PrivacyToggleButton } from '@/src/components/shared/PrivacyToggleButton';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { BudgetListView, useBudgetListViewModel } from '@/src/features/budget';
import { PlannedPaymentListView, usePlannedPayments } from '@/src/features/planned-payments';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { usePrimaryLeafPrepared } from '@/src/navigation/primaryPageNavigation';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import type { TabScreenChrome } from '@/src/components/layout/screenChrome';

export type CommitmentsTab = 'budgets' | 'planned';

export function CommitmentsPage({ tab = 'budgets' }: { tab?: CommitmentsTab }) {
  const { copyTone } = useCopyTone();
  const chrome = useMemo<TabScreenChrome>(
    () => ({
      kind: 'tab',
      screenTitle: getCopyCatalog(copyTone).ui.commitmentsRedesign.title,
      headerActions: <PrivacyToggleButton />,
    }),
    [copyTone],
  );
  return (
    <ScreenWithChrome
      chrome={chrome}
      scrollable={false}
      testID={tab === 'budgets' ? 'commitments-screen' : 'planned-payments-screen'}
    >
      {tab === 'budgets' ? <BudgetLeaf /> : <PlannedLeaf />}
    </ScreenWithChrome>
  );
}

function BudgetLeaf() {
  useCopyTone();
  const { workplaceId, defaultCurrencyCode } = useWorkplace();
  const active = usePrimaryLeafPrepared('commitments');
  const vm = useBudgetListViewModel(workplaceId, defaultCurrencyCode, active);
  return (
    <BudgetListView {...vm} onRetry={vm.retry} onCreate={() => AppNavigation.toBudgetForm()} />
  );
}

function PlannedLeaf() {
  useCopyTone();
  const { workplaceId } = useWorkplace();
  const active = usePrimaryLeafPrepared('planned-payments');
  const vm = usePlannedPayments(workplaceId, active);
  return (
    <PlannedPaymentListView
      {...vm}
      onRetry={vm.retry}
      onCreate={() => AppNavigation.toPlannedPaymentForm()}
    />
  );
}

export default CommitmentsPage;
