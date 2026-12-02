import { Icon, IconButton } from '@/src/components/core';
import { ScreenWithChrome } from '@/src/components/layout';
import type { TabScreenChrome } from '@/src/components/layout/screenChrome';
import { SearchableTabHeaderActions } from '@/src/components/shared/SearchableTabHeaderActions';
import { getCopyCatalog } from '@/src/constants';
import { Size } from '@/src/constants/design-tokens';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useMemo, useState } from 'react';
import { PeopleListView } from '../components/PeopleListView';
import { usePeopleListViewModel } from '../hooks/usePeopleListViewModel';

export function PeopleListScreen() {
  const { copyTone } = useCopyTone();
  const archiveCopy = getCopyCatalog(copyTone).ui.accounts.archive;
  const vm = usePeopleListViewModel();
  const [isSearching, setIsSearching] = useState(false);

  const { setQuery, setIncludeArchived } = vm;
  const onResetFilters = useCallback(() => {
    setQuery('');
    setIncludeArchived(false);
  }, [setIncludeArchived, setQuery]);

  const chrome = useMemo<TabScreenChrome>(
    () => ({
      kind: 'tab',
      screenTitle: 'People',
      isSearchActive: isSearching,
      headerActions: (
        <SearchableTabHeaderActions
          isSearching={isSearching}
          searchQuery={vm.query}
          onSearchChange={setQuery}
          onSearchExpandChange={setIsSearching}
          searchPlaceholder="Search people..."
          archive={
            vm.hasArchivedPeople || vm.includeArchived ? (
              <IconButton
                name={Icon.Archive}
                size={Size.iconSm}
                variant={vm.includeArchived ? 'primary' : 'surface'}
                onPress={() => setIncludeArchived(current => !current)}
                testID="people-show-archived-button"
                accessibilityLabel={
                  vm.includeArchived ? archiveCopy.hideArchived : archiveCopy.showArchived
                }
                accessibilityState={{ selected: vm.includeArchived }}
              />
            ) : null
          }
        />
      ),
    }),
    [
      archiveCopy,
      isSearching,
      setIncludeArchived,
      setQuery,
      vm.hasArchivedPeople,
      vm.includeArchived,
      vm.query,
    ],
  );

  return (
    <ScreenWithChrome chrome={chrome} scrollable={false}>
      <PeopleListView
        people={vm.people}
        isLoading={vm.isLoading}
        loadError={vm.loadError}
        hasArchivedPeople={vm.hasArchivedPeople}
        includeArchived={vm.includeArchived}
        query={vm.query}
        isSearching={isSearching}
        defaultCurrencyCode={vm.defaultCurrencyCode}
        balanceOverview={vm.balanceOverview}
        onResetFilters={onResetFilters}
        onShowArchived={() => setIncludeArchived(true)}
        onRetry={vm.reload}
        onPersonPress={AppNavigation.toPersonDetails}
      />
    </ScreenWithChrome>
  );
}
