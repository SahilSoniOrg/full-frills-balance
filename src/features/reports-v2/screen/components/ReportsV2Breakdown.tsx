import {
  AppButton,
  AppCard,
  AppText,
  EmptyStateView,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { ContextualExplanation } from '@/src/components/shared/ContextualExplanation';
import { ProportionalBar } from '@/src/components/shared/ProportionalBar';
import { ScreenSectionHeader } from '@/src/components/shared/ScreenSectionHeader';
import { Size, Spacing } from '@/src/constants/design-tokens';
import { Inline } from '@/src/design-system';
import { useTheme } from '@/src/hooks/use-theme';
import type { ReportSection } from '@/src/services/reports-v2/types/result';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MeasureText } from './ReportsV2MetricGrid';
import {
  explanationContextItems,
  explanationForBudgetUtilization,
  type ReportsV2ExplanationContext,
} from './reportExplanations';

const COLLAPSED_ROW_LIMIT = 12;

function measureNumber(measure: NonNullable<ReportSection['rows']>[number]['value']): number {
  return measure.kind === 'MONEY' ? measure.amount : (measure.value ?? 0);
}

export function ReportsV2Breakdown({
  section,
  context,
  dataNotes,
  onDrilldown,
  interactive = true,
}: {
  section: ReportSection;
  context: ReportsV2ExplanationContext;
  dataNotes: readonly string[];
  onDrilldown: (input: {
    label: string;
    accountIds?: readonly string[];
    journalIds?: readonly string[];
  }) => void;
  interactive?: boolean;
}) {
  const { theme } = useTheme();
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const expanded = expandedSectionId === section.id;
  if (!section.rows?.length)
    return (
      <EmptyStateView
        title={
          section.id === 'forecast'
            ? 'No scheduled activity in this period'
            : 'No activity in this period'
        }
        subtitle="Try a wider range or include planned activity."
        style={styles.empty}
      />
    );
  const maximum = Math.max(1, ...section.rows.map(item => Math.abs(measureNumber(item.value))));
  const budgetUtilization =
    section.id === 'budgets' ? explanationForBudgetUtilization() : undefined;
  return (
    <AppCard padding="none">
      <ScreenSectionHeader
        title="Details"
        subtitle={
          interactive
            ? 'Tap a row to inspect its journals'
            : 'Details will be available when the update finishes'
        }
        style={styles.breakdownHeader}
        action={
          <Inline align="center" gap="sm">
            {budgetUtilization ? (
              <ContextualExplanation
                title={budgetUtilization.title}
                meaning={budgetUtilization.meaning}
                interpretation={budgetUtilization.interpretation}
                unit={budgetUtilization.unit ?? 'Percent of budget'}
                context={explanationContextItems(context)}
                dataNotes={dataNotes}
                testID="reports-v2-explain-budget-utilization"
              />
            ) : null}
            <AppText variant="caption" color="secondary">
              {section.rows.length} items
            </AppText>
          </Inline>
        }
      />
      <ListGroup variant="plain">
        {(expanded ? section.rows : section.rows.slice(0, COLLAPSED_ROW_LIMIT)).map(item => {
          const value = measureNumber(item.value);
          return (
            <ListRow
              key={item.id}
              title={item.label}
              wrap
              disabled={!interactive}
              onPress={() => {
                if (!interactive) return;
                onDrilldown({
                  label: item.label,
                  accountIds: item.accountIds,
                  journalIds: item.journalIds,
                });
              }}
              accessibilityLabel={`Open ${item.label} details`}
              accessibilityState={{ disabled: !interactive }}
              subtitle={
                <ProportionalBar
                  width={`${Math.min(100, (Math.abs(value) / maximum) * 100)}%`}
                  trackColor={theme.surfaceSecondary}
                  fillColor={value < 0 ? theme.error : theme.primary}
                  trackStyle={styles.rowTrack}
                />
              }
              trailing={
                <View style={styles.rowValue}>
                  <MeasureText measure={item.value} variant="body" weight="semibold" />
                  {item.percentage && item.percentage.value !== null ? (
                    <AppText variant="caption" color="secondary">
                      {item.percentage.value.toFixed(1)}%
                    </AppText>
                  ) : item.percentage ? (
                    <AppText variant="caption" color="secondary">
                      Unavailable
                    </AppText>
                  ) : null}
                </View>
              }
              chevron={interactive}
            />
          );
        })}
      </ListGroup>
      {section.rows.length > COLLAPSED_ROW_LIMIT ? (
        <AppButton
          variant="ghost"
          size="sm"
          onPress={() =>
            setExpandedSectionId(current => (current === section.id ? null : section.id))
          }
          accessibilityLabel={
            expanded ? 'Show fewer details' : `Show all ${section.rows.length} details`
          }
          style={styles.showMoreButton}
        >
          {expanded ? 'Show less' : `Show all ${section.rows.length}`}
        </AppButton>
      ) : null}
    </AppCard>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 0 },
  breakdownHeader: {
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.lg,
  },
  rowTrack: {
    marginTop: Spacing.sm,
  },
  showMoreButton: { alignSelf: 'center', marginVertical: Spacing.sm },
  rowValue: { alignItems: 'flex-end', minWidth: Size.fieldNarrow, gap: Spacing.xs },
});
