import {
  AppButton,
  AppText,
  EmptyStateView,
  ErrorStateView,
  FilterChipButton,
  Icon,
  AppIcon,
  LoadingView,
  PressScaleTouchable,
} from '@/src/components/core';
import { ScreenWithChrome, type ScreenNavChrome } from '@/src/components/layout';
import { RevertChangeDialog } from '@/src/components/overlays/RevertChangeDialog';
import {
  SelectionPickerSheet,
  type SelectionOption,
} from '@/src/components/filters/SelectionPickerSheet';
import { AppConfig, getCopyCatalog, Size, Spacing, type CopyToneId } from '@/src/constants';
import { AuditLogItem } from '@/src/features/audit/components/AuditLogItem';
import { AuditLogViewModel } from '@/src/features/audit/hooks/useAuditLogViewModel';
import type {
  AuditEventFilter,
  AuditEntityFilter,
  AuditSourceFilter,
} from '@/src/features/audit/hooks/useAuditLogViewModel';
import { AUDIT_EVENT_TYPES } from '@/src/types/auditEvents';
import { useTheme } from '@/src/hooks/use-theme';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { FlashList } from '@shopify/flash-list';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

function getEntityFilters(): AuditEntityFilter[] {
  return [
    'all',
    ...(Object.keys(AppConfig.strings.audit.entityLabels) as Exclude<AuditEntityFilter, 'all'>[]),
  ];
}

function getSourceFilters(): { id: AuditSourceFilter; label: string }[] {
  return [
    { id: null, label: AppConfig.strings.audit.filters.all },
    ...Object.entries(AppConfig.strings.audit.sourceLabels).map(([source, label]) => ({
      id: source as Exclude<AuditSourceFilter, null>,
      label,
    })),
  ];
}

function getEventFilters(copyTone?: CopyToneId): SelectionOption<AuditEventFilter>[] {
  const auditCopy = getCopyCatalog(copyTone).ui.audit;
  return [
    { id: 'all', label: auditCopy.allEvents },
    ...AUDIT_EVENT_TYPES.map(eventType => {
      const entityType = eventType.slice(
        0,
        eventType.indexOf('.'),
      ) as keyof typeof auditCopy.entityLabels;
      const entityLabel = auditCopy.entityLabels[entityType] || entityType;
      const eventLabel = auditCopy.eventLabels[eventType] || eventType;
      return {
        id: eventType,
        label: `${entityLabel} · ${eventLabel}`,
        description: eventType,
      };
    }),
  ];
}

export function AuditLogView(vm: AuditLogViewModel & { chrome: ScreenNavChrome }) {
  const { theme } = useTheme();
  const { copyTone } = useCopyTone();
  const {
    chrome,
    logs,
    hasMore,
    loadMore,
    isLoadingMore,
    loadMoreError,
    entityFilter,
    onEntityFilterChange,
    sourceFilter,
    onSourceFilterChange,
    eventFilter,
    onEventFilterChange,
    correlationFilter,
    onCorrelationFilterChange,
    isExportingHistory,
    archiveExportProgress,
    onExportHistory,
    isFiltered,
    accountMap,
    entityStatusMap,
    workplaceCurrency,
    isLoading,
    error,
    retry,
    expandedIds,
    onToggleExpanded,
    onView,
    onRevert,
    revertRequest,
    onCloseRevert,
    workplaceId,
  } = vm;
  const [isEventPickerVisible, setEventPickerVisible] = useState(false);
  const eventFilterOptions = useMemo(() => {
    const allEventFilters = getEventFilters(copyTone);
    return entityFilter === 'all'
      ? allEventFilters
      : allEventFilters.filter(
          option => option.id === 'all' || option.id.startsWith(`${entityFilter}.`),
        );
  }, [entityFilter, copyTone]);
  const selectedEventLabel =
    eventFilterOptions.find(option => option.id === eventFilter)?.label ?? eventFilter;
  const exportLabel = isExportingHistory
    ? archiveExportProgress
      ? AppConfig.strings.audit.exportingHistoryProgress(
          archiveExportProgress.exportedCount,
          archiveExportProgress.totalAtStart,
        )
      : AppConfig.strings.audit.exportingHistory
    : AppConfig.strings.audit.exportHistory;

  const loadOlderControl = (
    <View>
      {loadMoreError && (
        <AppText variant="caption" style={{ color: theme.error, textAlign: 'center' }}>
          {AppConfig.strings.audit.loadOlderFailed}
        </AppText>
      )}
      <PressScaleTouchable
        onPress={loadMore}
        disabled={isLoadingMore}
        accessibilityRole="button"
        accessibilityState={{ disabled: isLoadingMore }}
        style={styles.loadMore}
      >
        <AppText variant="body" color="secondary">
          {isLoadingMore
            ? AppConfig.strings.audit.loadOlderLoading
            : AppConfig.strings.audit.loadOlder}
        </AppText>
      </PressScaleTouchable>
    </View>
  );

  const flashListExtraData = useMemo(
    () => ({ expandedIds, accountMap, entityStatusMap }),
    [expandedIds, accountMap, entityStatusMap],
  );

  return (
    <ScreenWithChrome chrome={chrome}>
      <View style={styles.viewContent}>
        {!isFiltered && (
          <View style={styles.archiveActionRow}>
            <AppText variant="caption" color="secondary" style={styles.archiveHelp}>
              {AppConfig.strings.audit.exportHistoryHelp}
            </AppText>
            <AppButton
              variant="secondary"
              size="sm"
              loading={isExportingHistory}
              onPress={onExportHistory}
              accessibilityLabel={exportLabel}
            >
              {exportLabel}
            </AppButton>
          </View>
        )}
        {error && logs.length === 0 ? (
          <ErrorStateView message={AppConfig.strings.audit.errors.loadFailed} onRetry={retry} />
        ) : isLoading ? (
          <LoadingView loading={isLoading} />
        ) : logs.length === 0 &&
          (isFiltered ||
            (entityFilter === 'all' &&
              sourceFilter === null &&
              eventFilter === 'all' &&
              correlationFilter === null)) ? (
          <EmptyStateView
            icon={Icon.Document}
            title={AppConfig.strings.audit.emptyLogs}
            style={styles.emptyState}
          />
        ) : (
          <>
            {!isFiltered &&
              (logs.length > 0 ||
                entityFilter !== 'all' ||
                sourceFilter !== null ||
                eventFilter !== 'all' ||
                correlationFilter !== null) && (
                <View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.filters}
                  >
                    {getEntityFilters().map(filter => (
                      <FilterChipButton
                        key={filter}
                        label={
                          filter === 'all'
                            ? AppConfig.strings.audit.filters.all
                            : AppConfig.strings.audit.filters[filter]
                        }
                        isActive={entityFilter === filter}
                        onPress={() => onEntityFilterChange(filter)}
                      />
                    ))}
                  </ScrollView>
                  <AppText variant="caption" color="secondary" style={styles.sourceFilterLabel}>
                    {AppConfig.strings.audit.sourceFilterLabel}
                  </AppText>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.filters}
                  >
                    {getSourceFilters().map(filter => (
                      <FilterChipButton
                        key={filter.id ?? 'all-sources'}
                        label={filter.label}
                        isActive={sourceFilter === filter.id}
                        onPress={() => onSourceFilterChange(filter.id)}
                      />
                    ))}
                  </ScrollView>
                  <View style={styles.eventFilterRow}>
                    <AppText variant="caption" color="secondary">
                      {AppConfig.strings.audit.eventFilterLabel}
                    </AppText>
                    <FilterChipButton
                      label={selectedEventLabel}
                      trailingIcon={Icon.ChevronDown}
                      isActive={eventFilter !== 'all'}
                      accessibilityLabel={`${AppConfig.strings.audit.eventFilterLabel}: ${selectedEventLabel}`}
                      onPress={() => setEventPickerVisible(true)}
                    />
                  </View>
                  {correlationFilter && (
                    <View style={styles.operationFilterRow}>
                      <AppText variant="caption" color="secondary">
                        {AppConfig.strings.audit.correlationLabel(correlationFilter)}
                      </AppText>
                      <PressScaleTouchable
                        onPress={() => onCorrelationFilterChange(null)}
                        accessibilityRole="button"
                        accessibilityLabel={AppConfig.strings.audit.clearCorrelationFilter}
                        style={styles.clearOperationFilter}
                      >
                        <AppIcon name={Icon.Close} size={Size.xs} color={theme.textSecondary} />
                        <AppText variant="caption" color="secondary">
                          {AppConfig.strings.audit.clearCorrelationFilter}
                        </AppText>
                      </PressScaleTouchable>
                    </View>
                  )}
                </View>
              )}
            <SelectionPickerSheet
              visible={isEventPickerVisible}
              title={AppConfig.strings.audit.eventFilterTitle}
              options={eventFilterOptions}
              selectedValue={eventFilter}
              onClose={() => setEventPickerVisible(false)}
              onSelect={onEventFilterChange}
            />
            {logs.length === 0 ? (
              <View style={styles.emptyFiltered}>
                <EmptyStateView
                  icon={Icon.Document}
                  title={AppConfig.strings.audit.emptyFilteredLogs}
                  style={styles.emptyState}
                />
              </View>
            ) : (
              <FlashList
                data={logs}
                extraData={flashListExtraData}
                renderItem={({ item }) => (
                  <AuditLogItem
                    item={item}
                    isExpanded={expandedIds.has(item.id)}
                    onToggle={() => onToggleExpanded(item.id)}
                    onView={onView}
                    onRevert={onRevert}
                    onShowRelated={isFiltered ? undefined : onCorrelationFilterChange}
                    accountMap={accountMap}
                    entityStatusMap={entityStatusMap}
                    workplaceCurrency={workplaceCurrency}
                  />
                )}
                keyExtractor={item => item.id}
                contentContainerStyle={styles.list}
                showsVerticalScrollIndicator={false}
                ListFooterComponent={hasMore ? loadOlderControl : null}
              />
            )}
          </>
        )}
      </View>
      <RevertChangeDialog
        request={revertRequest}
        workplaceId={workplaceId}
        surface="audit_log"
        onClose={onCloseRevert}
      />
    </ScreenWithChrome>
  );
}

const styles = StyleSheet.create({
  viewContent: {
    flex: 1,
  },
  emptyFiltered: {
    flex: 1,
  },
  emptyState: {
    flex: 1,
  },
  list: {
    padding: Spacing.lg,
  },
  archiveActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  archiveHelp: {
    flex: 1,
  },
  loadMore: {
    alignItems: 'center',
    paddingVertical: Spacing.md,
  },
  filters: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    gap: Spacing.xs,
  },
  sourceFilterLabel: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xs,
  },
  eventFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  operationFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  clearOperationFilter: {
    minHeight: Size.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
});
