import type { TabScreenChrome } from '@/src/components/layout/screenChrome';
import { journalCsvExportHeaderAction } from '@/src/components/journal/JournalCsvExportButton';
import { AppConfig, getCopyCatalog, Size } from '@/src/constants';
import { PrivacyToggleButton } from '@/src/components/shared/PrivacyToggleButton';
import { ScreenHeaderActions } from '@/src/components/shared/ScreenHeaderActions';
import { Icon } from '@/src/types/domainIcons';
import { JournalListView } from '@/src/features/journal/components/JournalListView';
import { useJournalList } from '@/src/features/journal/hooks/useJournalList';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useMemo, useEffect } from 'react';
import {
  usePrimaryPageActive,
  usePrimaryPageNavigation,
} from '@/src/navigation/primaryPageNavigation';

function JournalScreen() {
  const { copyTone } = useCopyTone();
  const { journal: strings } = getCopyCatalog(copyTone).ui;
  const { workplaceId } = useWorkplace();
  const isActive = usePrimaryPageActive('activity');
  const setPageSwipeLock = usePrimaryPageNavigation()?.setPageSwipeLock;

  const journalList = useJournalList(
    {
      enabled: isActive,
      pageSize: AppConfig.pagination.dashboardPageSize,
      emptyState: {
        title: strings.emptyTitle,
        subtitle: strings.emptySubtitle,
      },
    },
    workplaceId,
  );
  const isBlockingOverlayOpen =
    journalList.datePicker.visible || journalList.modals.activeModal !== null;
  useEffect(() => {
    const lockId = 'activity-overlay';
    setPageSwipeLock?.(lockId, isBlockingOverlayOpen);
    return () => setPageSwipeLock?.(lockId, false);
  }, [isBlockingOverlayOpen, setPageSwipeLock]);

  const csvExport = journalList.list.csvExport;

  const chrome = useMemo<TabScreenChrome>(() => {
    const exportAction = journalCsvExportHeaderAction(csvExport);
    return {
      screenTitle: strings.transactions,
      kind: 'tab',
      headerActions: (
        <ScreenHeaderActions
          actions={[
            ...(exportAction
              ? [
                  {
                    ...exportAction,
                    accessibilityLabel: strings.csvExport.label,
                    accessibilityHint: strings.csvExport.hint,
                  },
                ]
              : []),
            {
              name: Icon.Search,
              size: Size.iconSm,
              variant: 'surface',
              onPress: () => AppNavigation.toJournalSearch(),
              accessibilityLabel: 'Search and Filter',
            },
          ]}
          trailing={<PrivacyToggleButton />}
        />
      ),
      selection: journalList.selection.chrome,
    };
  }, [csvExport, journalList.selection.chrome, strings]);

  return (
    <JournalListView
      list={{ ...journalList.list, listHeader: null }}
      chrome={chrome}
      datePicker={journalList.datePicker}
      periodBar={journalList.periodBar}
      selection={journalList.selection}
      modals={journalList.modals}
    />
  );
}

export default JournalScreen;
