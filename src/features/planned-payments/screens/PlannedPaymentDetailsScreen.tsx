import {
  DetailHeaderMenuActions,
  type DetailMenuAction,
} from '@/src/components/shared/DetailHeaderMenuActions';
import { buildDetailNavChrome } from '@/src/components/layout/buildDetailNavChrome';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { getCopyCatalog } from '@/src/constants';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { PlannedPaymentDetailsView } from '@/src/features/planned-payments/components/PlannedPaymentDetailsView';
import { usePlannedPaymentDetailsViewModel } from '@/src/features/planned-payments/hooks/usePlannedPaymentDetailsViewModel';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { PlannedPaymentStatus } from '@/src/types/enums';
import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

function PlannedPaymentDetailsScreen() {
  const { copyTone } = useCopyTone();
  const { id } = useLocalSearchParams<{ id: string }>();
  const vm = usePlannedPaymentDetailsViewModel(id);
  const { outstandingJournalId, onOpenJournal } = vm;
  const chrome = useMemo<ScreenNavChrome>(() => {
    const { commitmentsRedesign: strings, plannedPayments } = getCopyCatalog(copyTone).ui;
    const screenTitle = plannedPayments.details.screenTitle;
    const actions: DetailMenuAction[] = vm.headerActions
      ? [
          { label: strings.edit, onPress: vm.headerActions.onEdit, testID: 'edit-button' },
          ...(vm.onToggleStatus
            ? [
                {
                  label: vm.status === PlannedPaymentStatus.PAUSED ? strings.resume : strings.pause,
                  onPress: vm.onToggleStatus,
                },
              ]
            : []),
          ...(outstandingJournalId
            ? [
                {
                  label: strings.openPending,
                  onPress: () => onOpenJournal(outstandingJournalId),
                },
              ]
            : []),
          {
            label: strings.delete,
            onPress: vm.headerActions.onDelete,
            destructive: true,
            testID: 'delete-button',
          },
        ].map(action => ({ ...action, disabled: !!vm.pendingAction }))
      : [];
    const phase = vm.isLoading ? 'loading' : vm.isMissing ? 'missing' : 'ready';
    const detailChrome = buildDetailNavChrome({
      phase,
      readyTitle: vm.nameText ?? screenTitle,
      loadingTitle: screenTitle,
      onBack: vm.onBack,
      headerActions: actions.length ? <DetailHeaderMenuActions actions={actions} /> : undefined,
    });
    if (phase !== 'ready') return detailChrome;
    return {
      ...detailChrome,
      selection: vm.selectionChrome,
    };
  }, [
    copyTone,
    vm.headerActions,
    vm.isLoading,
    vm.isMissing,
    vm.onBack,
    vm.nameText,
    vm.status,
    vm.pendingAction,
    vm.onToggleStatus,
    vm.selectionChrome,
    outstandingJournalId,
    onOpenJournal,
  ]);
  return <PlannedPaymentDetailsView {...vm} chrome={chrome} />;
}
export default withPrivacyScope(PlannedPaymentDetailsScreen);
