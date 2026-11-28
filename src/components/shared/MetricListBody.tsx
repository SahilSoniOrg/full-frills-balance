import { Layout, Size, Spacing } from '@/src/constants';
import { FlashList, type FlashListProps } from '@shopify/flash-list';
import type { ReactElement, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

export type MetricListBodyProps<T> = {
  data: readonly T[];
  keyExtractor: (item: T, index: number) => string;
  renderItem: (info: { item: T; index: number }) => ReactElement | null;
  /** Metric hero (+ optional banners) above the list. */
  listHeader?: ReactNode;
  listEmpty?: ReactNode;
  extraData?: unknown;
  getItemType?: (item: T, index: number) => string;
} & Pick<FlashListProps<T>, 'maintainVisibleContentPosition'>;

/**
 * Shared FlashList chrome for Accounts / Categories / People:
 * hero header padding, horizontal list inset, tab bottom inset, empty placement.
 */
export function MetricListBody<T>({
  data,
  keyExtractor,
  renderItem,
  listHeader,
  listEmpty,
  extraData,
  getItemType,
  maintainVisibleContentPosition,
}: MetricListBodyProps<T>) {
  return (
    <View style={styles.container}>
      <FlashList
        keyboardShouldPersistTaps="handled"
        data={data}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        extraData={extraData}
        getItemType={getItemType}
        maintainVisibleContentPosition={maintainVisibleContentPosition}
        ListHeaderComponent={
          listHeader ? <View style={styles.header}>{listHeader}</View> : undefined
        }
        ListEmptyComponent={
          listEmpty ? <View style={styles.emptyState}>{listEmpty}</View> : undefined
        }
        contentContainerStyle={styles.listContainer}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  listContainer: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Layout.listBottomInset.tab,
  },
  header: {
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
  },
  emptyState: {
    marginTop: Spacing.xxl,
    alignItems: 'center',
  },
});

/** Shared empty-state centering for MetricListBody empties. */
export const metricListEmptyContentStyle = StyleSheet.create({
  content: {
    alignItems: 'center',
  },
}).content;

/** Section title rhythm under the hero — first section has no extra top gap. */
export const metricListSectionHeaderStyles = StyleSheet.create({
  container: {
    minHeight: Size.touchTarget,
    marginTop: Spacing.lg,
    marginBottom: Spacing.xs,
  },
  first: {
    marginTop: 0,
  },
});
