import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Icon,
  AppIcon,
  AppSegmentedControl,
  AppText,
  PressScaleTouchable,
} from '@/src/components/core';
import { plannedModeOptions } from './JournalEntrySubmitBar';
import { Spacing, Shape, Size } from '@/src/constants';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useTheme } from '@/src/hooks/use-theme';
import type { BulkJournalRow, BulkJournalRowActions } from '../types/bulkJournal';
import type { AccountFields } from '@/src/types/plainDtos';
import type { AccountRole } from '@/src/types/domainJournal';
import type { CreateAccountIntent } from '@/src/components/account-selection';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { Icon as DomainIcon } from '@/src/types/domainIcons';
import { EntryTransactionCard } from './EntryTransactionCard';
import type { ExpansionPosition } from '@/src/components/account-selection/AccountPickerPanel';
import { getBulkJournalRowError } from '../hooks/bulkJournalHelpers';
import { buildSimpleFormAccountSections } from '@/src/services/journal/simpleJournalHelpers';
import { filterToLeafAccounts } from '@/src/services/journal/guidedJournalAccountEligibility';
import { resolveSimpleTypeAccentColor } from '../journalEntryPresentation';
import { useJournalSuggestions } from '@/src/features/journal/hooks/useJournalSuggestions';
import type { WorkplaceId } from '@/src/types/ids';
import dayjs from 'dayjs';
import type { PersonPickerGroup } from '@/src/components/account-selection/personAccountGrouping';

const BATCH_SUGGESTION_MAX_HEIGHT = Size.xxl * 2 + Size.lg;

interface BulkEntryRowProps {
  row: BulkJournalRow;
  index: number;
  accounts: AccountFields[];
  workplaceCurrency: string;
  workplaceId: WorkplaceId;
  rowActions: BulkJournalRowActions;
  onRemove: (id: string) => void;
  onDateTimePickerRequest: (id: string) => void;
  accountExpansion: ExpansionPosition;
  onToggleAccountExpansion: (id: string, side: 'left' | 'right') => void;
  onSwapAccounts: (id: string) => void;
  onRefreshRate: (id: string) => void;
  onSuggestionInteractionChange?: (interacting: boolean) => void;
  onCreateAccountRequest?: (rowId: string, role: AccountRole, intent: CreateAccountIntent) => void;
  peopleGroups?: readonly PersonPickerGroup[];
  onCreatePersonRequest?: () => void;
}

export const BulkEntryRow = React.memo(
  ({
    row,
    index,
    accounts,
    workplaceId,
    rowActions,
    onRemove,
    onDateTimePickerRequest,
    accountExpansion,
    onToggleAccountExpansion,
    onSwapAccounts,
    onRefreshRate,
    onSuggestionInteractionChange,
    onCreateAccountRequest,
    peopleGroups,
    onCreatePersonRequest,
  }: BulkEntryRowProps) => {
    useCopyTone();
    const { theme } = useTheme();
    const { suggestions, suggestionState, loadSuggestions } = useJournalSuggestions(
      workplaceId,
      row.description,
      row.transactionType,
    );
    const leafAccounts = useMemo(() => filterToLeafAccounts(accounts), [accounts]);
    const personAccountIds = useMemo(
      () => new Set(peopleGroups?.flatMap(group => group.accountIds) ?? []),
      [peopleGroups],
    );
    const accountSections = useMemo(
      () =>
        buildSimpleFormAccountSections(row.transactionType, {
          leafAccounts,
          accountPool: accounts,
          sourceId: row.sourceId,
          destinationId: row.destinationId,
          personAccountIds,
        }),
      [
        accounts,
        leafAccounts,
        personAccountIds,
        row.destinationId,
        row.sourceId,
        row.transactionType,
      ],
    );
    const rowDate = useMemo(() => dayjs(row.journalDate).format('YYYY-MM-DD'), [row.journalDate]);
    const rowTime = useMemo(() => dayjs(row.journalDate).format('HH:mm'), [row.journalDate]);
    const rowError = getBulkJournalRowError(row);
    const updateRowDateTime = (date: string, time: string) => {
      rowActions.setJournalDate(row.id, dayjs(`${date}T${time}`).valueOf());
    };
    return (
      <View style={[styles.container, { borderColor: rowError ? theme.error : theme.border }]}>
        <EntryTransactionCard
          density="compact"
          type={row.transactionType}
          onChangeType={type => rowActions.setTransactionType(row.id, type)}
          accentColor={resolveSimpleTypeAccentColor(row.transactionType, theme)}
          amount={row.amount}
          onChangeAmount={value => rowActions.setAmount(row.id, value)}
          amountTestID={`bulk-amount-${row.id}`}
          pair={row.pair}
          onManualBaseRateChange={(role, value) =>
            rowActions.setManualBaseRate(row.id, role, value)
          }
          onConvertedAmountChange={value => {
            const nextAmount = Number.parseFloat(value);
            if (Number.isFinite(nextAmount) && nextAmount > 0) {
              rowActions.setConvertedAmount(row.id, nextAmount);
            }
          }}
          onResetToApiRate={() => onRefreshRate(row.id)}
          fxTestIDPrefix={`bulk-${row.id}`}
          accountSections={accountSections}
          accounts={accounts}
          sourceId={row.sourceId}
          destinationId={row.destinationId}
          expansionPosition={accountExpansion}
          onToggleExpansion={side => onToggleAccountExpansion(row.id, side)}
          onSelectSource={id => {
            rowActions.setSourceAccount(row.id, id);
            onToggleAccountExpansion(row.id, 'left');
          }}
          onSelectDestination={id => {
            rowActions.setDestinationAccount(row.id, id);
            onToggleAccountExpansion(row.id, 'right');
          }}
          onSwapAccounts={() => onSwapAccounts(row.id)}
          onCreateAccountRequest={
            onCreateAccountRequest
              ? (role, intent) => onCreateAccountRequest(row.id, role, intent)
              : undefined
          }
          peopleGroups={peopleGroups}
          onCreatePersonRequest={onCreatePersonRequest}
          accountTestIDPrefix={`bulk-route-${row.id}`}
          meta={{
            description: row.description,
            setDescription: value => {
              void loadSuggestions();
              rowActions.setDescription(row.id, value);
            },
            date: rowDate,
            setDate: date => updateRowDateTime(date, rowTime),
            time: rowTime,
            setTime: time => updateRowDateTime(rowDate, time),
            notes: row.notes,
            setNotes: value => rowActions.setNotes(row.id, value),
            suggestions,
            suggestionState,
            suggestionMaxHeight: BATCH_SUGGESTION_MAX_HEIGHT,
            onSuggestionInteractionChange,
            activeTabType: row.transactionType,
            accounts,
            onDescriptionFocus: () => {
              void loadSuggestions();
            },
            onSelectSuggestion: suggestion => rowActions.applySuggestion(row.id, suggestion),
            onDateTimePickerRequest: () => onDateTimePickerRequest(row.id),
            leadingContent: (
              <AppText variant="caption" color="secondary" weight="bold">
                #{index + 1}
              </AppText>
            ),
            trailingAction: (
              <PressScaleTouchable
                onPress={() => onRemove(row.id)}
                style={styles.deleteButton}
                hitSlop={{
                  top: Spacing.md,
                  bottom: Spacing.md,
                  left: Spacing.md,
                  right: Spacing.md,
                }}
                accessibilityRole="button"
                accessibilityLabel={`Delete entry ${index + 1}`}
                testID={`bulk-delete-${row.id}`}
              >
                <AppIcon name={Icon.Delete} size={Size.iconXs} color={theme.textSecondary} />
              </PressScaleTouchable>
            ),
            descriptionTestID: `bulk-description-${index + 1}`,
            descriptionClearTestID: `bulk-clear-description-${index + 1}`,
          }}
          metaContainerStyle={styles.metaCardEmbedded}
          exchangeRateContainerStyle={styles.fxCardEmbedded}
          accountSectionsContainerStyle={styles.accountSelector}
        />

        {row.suggestionNotice ? (
          <NoticeBanner
            message={row.suggestionNotice}
            tone="warning"
            style={{ marginTop: Spacing.sm }}
            testID={`bulk-suggestion-notice-${row.id}`}
          />
        ) : null}

        {row.journalDate > Date.now() ? (
          <View style={styles.plannedRow}>
            <AppSegmentedControl
              options={plannedModeOptions(false)}
              value={row.plannedMode ?? 'auto'}
              onChange={mode => rowActions.setPlannedMode(row.id, mode)}
              size="sm"
              flex
              testID={`bulk-planned-mode-${index + 1}`}
            />
          </View>
        ) : null}

        {/* Validation error — shown below all content */}
        {rowError ? (
          <NoticeBanner
            message={rowError}
            tone="error"
            icon={DomainIcon.Error}
            style={{ marginTop: Spacing.sm }}
          />
        ) : null}
      </View>
    );
  },
);

BulkEntryRow.displayName = 'BulkEntryRow';

const styles = StyleSheet.create({
  plannedRow: {
    marginTop: Spacing.sm,
  },
  container: {
    padding: Spacing.md,
    borderRadius: Shape.radius.xl,
    borderWidth: 1,
    marginBottom: Spacing.md,
    position: 'relative',
  },
  deleteButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Shape.radius.full,
  },
  metaCardEmbedded: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    marginTop: -Spacing.sm,
    marginBottom: Spacing.sm,
  },
  // The folder picker is embedded inside a row card. Give it a definite
  // width so pill text measures against the row, not an intrinsic child width.
  accountSelector: {
    alignSelf: 'stretch',
    marginHorizontal: 0,
    width: '100%',
  },
  fxCardEmbedded: {
    marginHorizontal: 0,
    marginTop: 0,
    alignSelf: 'stretch',
  },
});
