import { AppButton, AppText, EmptyStateView, ErrorStateView, Icon } from '@/src/components/core';
import {
  MetricListBody,
  metricListEmptyContentStyle,
} from '@/src/components/shared/MetricListBody';
import { ListSectionHeader } from '@/src/components/shared/ListSectionHeader';
import { Spacing } from '@/src/constants/design-tokens';
import { Inline } from '@/src/design-system';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useCallback, useMemo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTheme } from '@/src/hooks/use-theme';
import type { PeopleListEntry } from '../hooks/usePeopleListViewModel';
import { PeopleBalanceOverview, PeopleBalanceOverviewSecondary } from './PeopleBalanceOverview';
import { PersonCard } from './PersonCard';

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
  const { theme } = useTheme();
  const hasFilters = Boolean(query.trim()) || includeArchived;
  const archivedOnlyHidden = !hasFilters && people.length === 0 && hasArchivedPeople;
  const showHero = !isSearching && !query.trim();

  const keyExtractor = useCallback((item: PeopleListEntry) => item.person.id, []);
  const renderItem = useCallback(
    ({ item }: { item: PeopleListEntry }) => (
      <PersonCard
        row={item}
        fallbackCurrencyCode={defaultCurrencyCode}
        onPress={() => onPersonPress(item.person.id)}
      />
    ),
    [defaultCurrencyCode, onPersonPress],
  );

  const listHeader = useMemo(() => {
    const hero = showHero ? (
      <PeopleBalanceOverview
        currencyCode={balanceOverview.currencyCode}
        owedToYou={balanceOverview.owedToYou}
        youOwe={balanceOverview.youOwe}
      >
        {balanceOverview.secondaryCurrencyLines.length > 0 ? (
          <PeopleBalanceOverviewSecondary entries={balanceOverview.secondaryCurrencyLines} />
        ) : null}
      </PeopleBalanceOverview>
    ) : null;

    const filterBanner =
      hasFilters && people.length > 0 ? (
        <Inline
          justifyContent="space-between"
          alignItems="center"
          paddingHorizontal="xs"
          marginBottom="sm"
        >
          <AppText variant="caption" color="secondary">
            {[
              query.trim() ? `Filtered by "${query.trim()}"` : null,
              includeArchived ? 'Including archived' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </AppText>
          <AppButton variant="ghost" size="sm" onPress={onResetFilters}>
            Reset
          </AppButton>
        </Inline>
      ) : null;

    const section =
      people.length > 0 ? (
        <ListSectionHeader title="People" count={people.length} style={styles.sectionHeader} />
      ) : null;

    if (!hero && !filterBanner && !section) return null;
    return (
      <View>
        {hero}
        {filterBanner}
        {section}
      </View>
    );
  }, [
    balanceOverview,
    hasFilters,
    includeArchived,
    onResetFilters,
    people.length,
    query,
    showHero,
  ]);

  const listEmpty = isLoading ? (
    <ActivityIndicator size="small" color={theme.primary} />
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
      data={people}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      listHeader={listHeader}
      listEmpty={listEmpty}
      extraData={{ hasFilters, includeArchived, query }}
    />
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    marginBottom: Spacing.sm,
    paddingHorizontal: Spacing.xs,
  },
});
