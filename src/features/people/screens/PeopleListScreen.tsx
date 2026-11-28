import { Icon, IconButton } from '@/src/components/core';
import { ScreenWithChrome } from '@/src/components/layout';
import type { TabScreenChrome } from '@/src/components/layout/screenChrome';
import { SearchableTabHeaderActions } from '@/src/components/shared/SearchableTabHeaderActions';
import { Size } from '@/src/constants/design-tokens';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useMemo, useState } from 'react';
import { PeopleListView } from '../components/PeopleListView';
import { usePeopleListViewModel } from '../hooks/usePeopleListViewModel';

export function PeopleListScreen() {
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
                accessibilityLabel={vm.includeArchived ? 'Hide archived' : 'Show archived'}
                accessibilityState={{ selected: vm.includeArchived }}
              />
            ) : null
          }
        />
      ),
    }),
    [isSearching, setIncludeArchived, setQuery, vm.hasArchivedPeople, vm.includeArchived, vm.query],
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
