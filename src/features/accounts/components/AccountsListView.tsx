import { LIST_SELECTION_LONG_PRESS_MS } from '@/src/constants/gesture-constants';
import { ListSectionAmount } from '@/src/components/shared/ListSectionAmount';
import { CashFlowCard } from '@/src/components/shared/CashFlowCard';
import {
  MetricListBody,
  metricListEmptyContentStyle,
  metricListSectionHeaderStyles,
} from '@/src/components/shared/MetricListBody';
import { NetWorthCard } from '@/src/components/shared/NetWorthCard';
import {
  EmptyStateView,
  ErrorStateView,
  Icon,
  LoadingView,
  PressScaleTouchable,
} from '@/src/components/core';
import { AppConfig, Size, Spacing } from '@/src/constants';
import { getCopyCatalog } from '@/src/constants/copy/copyRegistry';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { AccountCard } from '@/src/features/accounts/components/AccountCard';
import { AccountsListModals } from '@/src/features/accounts/components/AccountsListModals';
import { ListSectionHeader } from '@/src/components/shared/ListSectionHeader';
import { SelectionIndicator } from '@/src/components/shared/SelectionIndicator';
import type { AccountsListViewProps } from '@/src/features/accounts/hooks/accountsListTypes';
import {
  AccountCardViewModel,
  AccountSectionViewModel,
} from '@/src/features/accounts/utils/transformAccounts';
import {
  buildAccountListRows,
  type AccountListRow,
} from '@/src/features/accounts/helpers/accountListRows';
import { useCallback, useMemo } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { showIncompleteFxDetails } from '@/src/services/currency/incompleteFxDetails';

const SECTION_SELECT_HIT_SLOP = {
  top: Spacing.sm,
  bottom: Spacing.sm,
  left: Spacing.sm,
  right: Spacing.sm,
} as const;

export function AccountsListView({
  sections,
  accountDisplayNames,
  onToggleSection,
  onToggleSectionSelect,
  onAccountPress,
  onAccountLongPress,
  onAccountActionPress,
  selectedAccountIds,
  isSelectionModeActive,
  modals,
  onCollapseAccount,
  onCreateAccount,
  isLoading,
  error,
  retry,
  netWorth,
  totalAssets,
  totalLiabilities,
  inflowPeriod,
  setInflowPeriod,
  inflowIncome,
  inflowExpense,
  isPeriodLoading,
  hasUnvaluedEntries,
  currencyCode,
  activeTab,
}: AccountsListViewProps) {
  const { copyTone } = useCopyTone();
  const rows = useMemo(() => buildAccountListRows(sections), [sections]);
  const keyExtractor = useCallback((item: AccountListRow) => item.key, []);

  const renderItem = useCallback(
    ({ item, section }: { item: AccountCardViewModel; section: AccountSectionViewModel }) => {
      if (section.isCollapsed) return null;
      return (
        <AccountCard
          account={item}
          displayName={accountDisplayNames?.get(item.id)}
          isLoading={isLoading}
          onPress={onAccountPress}
          onLongPress={onAccountLongPress}
          onActionPress={onAccountActionPress}
          onCollapse={onCollapseAccount}
          dividerColor="divider"
          surfaceColor="surface"
          isSelected={selectedAccountIds.has(item.id)}
          isSelectionModeActive={isSelectionModeActive}
        />
      );
    },
    [
      isLoading,
      accountDisplayNames,
      onAccountPress,
      onAccountLongPress,
      onAccountActionPress,
      onCollapseAccount,
      selectedAccountIds,
      isSelectionModeActive,
    ],
  );

  const renderSectionHeader = useCallback(
    ({ section, isFirst }: { section: AccountSectionViewModel; isFirst: boolean }) => {
      const uiCopy = getCopyCatalog(copyTone).ui;
      const sectionKey = section.type ?? section.title;
      const sectionTestIdSuffix = sectionKey.toLowerCase();
      const sectionAccountIds = section.accountIds;
      const isAllSectionSelected =
        sectionAccountIds.length > 0 && sectionAccountIds.every(id => selectedAccountIds.has(id));
      const isSomeSectionSelected =
        !isAllSectionSelected && sectionAccountIds.some(id => selectedAccountIds.has(id));
      const selectionTrailing =
        isSelectionModeActive && sectionAccountIds.length > 0 ? (
          <PressScaleTouchable
            onPress={() => onToggleSectionSelect(sectionAccountIds)}
            hitSlop={SECTION_SELECT_HIT_SLOP}
            style={styles.sectionSelectButton}
            accessibilityRole="checkbox"
            accessibilityState={{
              checked: isAllSectionSelected ? true : isSomeSectionSelected ? 'mixed' : false,
            }}
            accessibilityLabel={`Select all ${section.title} accounts`}
            testID={`section-select-${sectionTestIdSuffix}`}
          >
            <SelectionIndicator
              selected={isAllSectionSelected ? true : isSomeSectionSelected ? 'mixed' : false}
            />
          </PressScaleTouchable>
        ) : undefined;

      return (
        <ListSectionHeader
          size="lg"
          title={section.title}
          subtitle={
            activeTab === 'categories'
              ? uiCopy.accounts.categoryCount(section.count)
              : uiCopy.accounts.accountCount(section.count)
          }
          expanded={!section.isCollapsed}
          onToggle={() => onToggleSection(sectionKey)}
          onLongPress={() => {
            Keyboard.dismiss();
            onToggleSectionSelect(sectionAccountIds);
          }}
          delayLongPress={LIST_SELECTION_LONG_PRESS_MS}
          accessibilityHint={section.isCollapsed ? 'Expand section' : 'Collapse section'}
          style={[
            metricListSectionHeaderStyles.container,
            isFirst && metricListSectionHeaderStyles.first,
          ]}
          testID={`section-control-${sectionTestIdSuffix}`}
          trailing={selectionTrailing}
          hideChevron={selectionTrailing != null}
          amount={
            <ListSectionAmount
              kind="accountTotal"
              amount={section.total}
              currencyCode={currencyCode}
              color={section.totalColor}
            />
          }
        />
      );
    },
    [
      activeTab,
      copyTone,
      currencyCode,
      isSelectionModeActive,
      onToggleSection,
      onToggleSectionSelect,
      selectedAccountIds,
    ],
  );

  const renderRow = useCallback(
    ({ item, index }: { item: AccountListRow; index: number }) =>
      item.kind === 'section'
        ? renderSectionHeader({ section: item.section, isFirst: index === 0 })
        : renderItem({ item: item.account, section: item.section }),
    [renderItem, renderSectionHeader],
  );

  const extraData = useMemo(
    () => ({
      selectedAccountIds,
      isSelectionModeActive,
      accountDisplayNames,
    }),
    [selectedAccountIds, isSelectionModeActive, accountDisplayNames],
  );

  const listHeader =
    activeTab === 'accounts' ? (
      <NetWorthCard
        netWorth={netWorth}
        totalAssets={totalAssets}
        totalLiabilities={totalLiabilities}
        currencyCode={currencyCode}
        isLoading={isLoading}
      />
    ) : (
      <CashFlowCard
        totalIncome={inflowIncome}
        totalExpense={inflowExpense}
        inflowPeriod={inflowPeriod}
        onChangePeriod={setInflowPeriod}
        currencyCode={currencyCode}
        isLoading={isLoading || isPeriodLoading}
        warning={
          inflowPeriod === '30days' && hasUnvaluedEntries
            ? AppConfig.strings.reports.incompleteFxWarning
            : undefined
        }
        onWarningPress={
          inflowPeriod === '30days' && hasUnvaluedEntries
            ? () =>
                showIncompleteFxDetails({
                  context: 'cash-flow',
                  currencyCode,
                })
            : undefined
        }
      />
    );

  const listEmpty = isLoading ? (
    <LoadingView loading variant="inline" />
  ) : (
    <EmptyStateView
      title={
        activeTab === 'categories'
          ? AppConfig.strings.accounts.emptyCategoriesTitle
          : AppConfig.strings.accounts.emptyTitle
      }
      subtitle={
        activeTab === 'categories'
          ? AppConfig.strings.accounts.emptyCategoriesSubtitle
          : AppConfig.strings.accounts.emptySubtitle
      }
      icon={activeTab === 'categories' ? Icon.Tag : Icon.Wallet}
      primaryActionLabel={
        activeTab === 'categories'
          ? AppConfig.strings.accounts.categoryForm.createCategory
          : AppConfig.strings.accounts.picker.createAccount
      }
      onPrimaryAction={onCreateAccount}
      style={metricListEmptyContentStyle}
    />
  );

  const body = (
    <View style={styles.container}>
      <MetricListBody
        data={rows}
        keyExtractor={keyExtractor}
        renderItem={renderRow}
        getItemType={item => item.kind}
        maintainVisibleContentPosition={{ disabled: true }}
        extraData={extraData}
        listHeader={listHeader}
        listEmpty={listEmpty}
      />
      <AccountsListModals {...modals} />
    </View>
  );

  if (error && sections.length === 0) {
    return <ErrorStateView message="We could not load accounts." onRetry={retry} />;
  }
  return body;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  sectionSelectButton: {
    minWidth: Size.touchTarget,
    minHeight: Size.touchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
