import { DetailHeaderMenuActions } from '@/src/components/shared/DetailHeaderMenuActions';
import { buildDetailNavChrome } from '@/src/components/layout/buildDetailNavChrome';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { getCopyCatalog } from '@/src/constants';
import { withPrivacyScope } from '@/src/contexts/PrivacyScope';
import { JournalDetailsView } from '@/src/features/journal/components/JournalDetailsView';
import { useJournalDetailsViewModel } from '@/src/features/journal/hooks/useJournalDetailsViewModel';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useTheme } from '@/src/hooks/use-theme';
import { useMemo } from 'react';
import { Icon } from '@/src/types/domainIcons';

function JournalDetailsScreen() {
  const { copyTone } = useCopyTone();
  const vm = useJournalDetailsViewModel();
  const { theme } = useTheme();
  const phase = vm.isLoading ? 'loading' : vm.details ? 'ready' : 'missing';

  const chrome = useMemo<ScreenNavChrome>(() => {
    const strings = getCopyCatalog(copyTone).ui.journalDetails;
    return buildDetailNavChrome({
      phase,
      readyTitle: strings.title,
      onBack: vm.onBack,
      headerActions: (
        <DetailHeaderMenuActions
          leadingActions={[
            {
              name: Icon.Edit,
              onPress: vm.headerActions.onEdit,
              variant: 'surface',
              iconColor: theme.text,
              testID: 'edit-button',
              accessibilityLabel: strings.edit,
            },
          ]}
          actions={[
            {
              label: strings.duplicate,
              onPress: vm.headerActions.onCopy,
              testID: 'copy-button',
            },
            {
              label: strings.delete,
              onPress: vm.headerActions.onDelete,
              testID: 'delete-button',
              destructive: true,
            },
          ]}
        />
      ),
    });
  }, [
    phase,
    theme.text,
    vm.headerActions.onCopy,
    vm.headerActions.onDelete,
    vm.headerActions.onEdit,
    vm.onBack,
    copyTone,
  ]);

  return <JournalDetailsView {...vm} chrome={chrome} />;
}

export default withPrivacyScope(JournalDetailsScreen);
