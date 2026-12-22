import { EmptyStateView, ErrorStateView, Icon, ListRow, LoadingView } from '@/src/components/core';
import {
  MetricListBody,
  metricListEmptyContentStyle,
  metricListSectionHeaderStyles,
} from '@/src/components/shared/MetricListBody';
import { ListSectionHeader } from '@/src/components/shared/ListSectionHeader';
import { getCopyCatalog } from '@/src/constants';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useMemo } from 'react';
import type { PeopleListEntry } from '../hooks/usePeopleListViewModel';
import { PeopleBalanceOverview, PeopleBalanceOverviewSecondary } from './PeopleBalanceOverview';
import { PersonCard } from './PersonCard';

type PeopleListRow =
  | { kind: 'section'; key: 'section'; count: number }
  | { kind: 'person'; key: string; row: PeopleListEntry };

export type PeopleListViewProps = {
  people: readonly PeopleListEntry[];
  isLoading: boolean;
  loadError: string | null;
  hasArchivedPeople: boolean;
  includeArchived: boolean;
  query: string;
  isSearching: boolean;
  defaultCurrencyCode: string;
  balanceOverview: {
    currencyCode: string;
    owedToYou: number;
    youOwe: number;
    secondaryCurrencyLines: readonly string[];
  };
  onResetFilters: () => void;
  onShowArchived: () => void;
  onRetry: () => void;
  onPersonPress: (personId: string) => void;
};

export function PeopleListView({
  people,
  isLoading,
  loadError,
  hasArchivedPeople,
  includeArchived,
  query,
  isSearching,
  defaultCurrencyCode,
  balanceOverview,
  onResetFilters,
  onShowArchived,
  onRetry,
  onPersonPress,
}: PeopleListViewProps) {
  const { copyTone } = useCopyTone();
  const workplace = useOptionalWorkplace();
  const hasFilters = Boolean(query.trim()) || includeArchived;
  const archivedOnlyHidden = !hasFilters && people.length === 0 && hasArchivedPeople;
  const showHero = !isSearching && !query.trim();

  const rows = useMemo((): PeopleListRow[] => {
    if (people.length === 0) return [];
    return [
      { kind: 'section', key: 'section', count: people.length },
      ...people.map((row): PeopleListRow => ({ kind: 'person', key: row.person.id, row })),
    ];
  }, [people]);

  const keyExtractor = useCallback((item: PeopleListRow) => item.key, []);
  const getItemType = useCallback((item: PeopleListRow) => item.kind, []);

  const renderItem = useCallback(
    ({ item }: { item: PeopleListRow }) => {
      if (item.kind === 'section') {
        return (
          <ListSectionHeader
            title="People"
            subtitle={getCopyCatalog(copyTone).ui.common.personCount(item.count)}
            style={[metricListSectionHeaderStyles.container, metricListSectionHeaderStyles.first]}
          />
        );
      }
      return (
        <PersonCard
          row={item.row}
          fallbackCurrencyCode={defaultCurrencyCode}
          onPress={() => onPersonPress(item.row.person.id)}
        />
      );
    },
    [defaultCurrencyCode, onPersonPress, copyTone],
  );

  const listHeader = showHero ? (
    <>
      <PeopleBalanceOverview
        currencyCode={balanceOverview.currencyCode}
        owedToYou={balanceOverview.owedToYou}
        youOwe={balanceOverview.youOwe}
      >
        {balanceOverview.secondaryCurrencyLines.length > 0 ? (
          <PeopleBalanceOverviewSecondary entries={balanceOverview.secondaryCurrencyLines} />
        ) : null}
      </PeopleBalanceOverview>
      {workplace && (
        <ListRow
          icon={Icon.Handshake}
          title="Auto-settle People balances"
          subtitle={workplace.activeWorkplace.name}
          onPress={() => AppNavigation.toWorkplaceManagement('auto-settle-people')}
          testID="people-auto-settle-settings"
        />
      )}
    </>
  ) : null;

  const listEmpty = isLoading ? (
    <LoadingView loading variant="inline" />
  ) : (
    <EmptyStateView
      title={
        hasFilters
          ? 'No matching people'
          : archivedOnlyHidden
            ? 'All people are archived'
            : 'No people yet'
      }
      subtitle={
        hasFilters
          ? 'Try a different name or reset active filters.'
          : archivedOnlyHidden
            ? 'Turn on archived people to view or restore past ledgers.'
            : 'Use the Add button in the tab bar to start tracking shared balances.'
      }
      icon={archivedOnlyHidden ? Icon.Archive : Icon.User}
      primaryActionLabel={
        hasFilters ? 'Reset filters' : archivedOnlyHidden ? 'Show archived' : 'Add person'
      }
      onPrimaryAction={
        hasFilters
          ? onResetFilters
          : archivedOnlyHidden
            ? onShowArchived
            : () => AppNavigation.toPersonCreation()
      }
      style={metricListEmptyContentStyle}
    />
  );

  if (loadError && people.length === 0 && !isLoading) {
    return <ErrorStateView message={loadError} onRetry={onRetry} />;
  }

  return (
    <MetricListBody
      data={rows}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      getItemType={getItemType}
      listHeader={listHeader}
      listEmpty={listEmpty}
      extraData={{ hasFilters, includeArchived, query }}
    />
  );
}
