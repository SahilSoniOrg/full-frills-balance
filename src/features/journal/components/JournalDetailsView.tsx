import { EmptyStateView } from '@/src/components/shared/EmptyStateView';
import { LoadingView } from '@/src/components/shared/LoadingView';
import { Icon, IconTile, ListGroup, ListRow } from '@/src/components/core';
import { ScreenWithChrome } from '@/src/components/layout';
import type { ScreenNavChrome } from '@/src/components/layout/screenChrome';
import { Box, Stack } from '@/src/design-system';
import type { JournalDetailsViewModel } from '@/src/features/journal/hooks/useJournalDetailsViewModel';
import { AppConfig } from '@/src/constants';
import { usePersonAccountDisplayLabels } from '@/src/hooks/usePersonAccountDisplayLabels';
import { useMemo } from 'react';
import type { JournalSplitItemViewModel } from '../journalDetailsPresentation';
import { JournalSummary } from './details/JournalSummary';
import { JournalNote } from './details/JournalNote';
import { JournalPlannedActions } from './details/JournalPlannedActions';
import { JournalEntries } from './details/JournalEntries';
import { JournalAccountingIssues } from './details/JournalAccountingIssues';
import { JournalBudgetImpact } from './details/JournalBudgetImpact';
import { JournalSchedule } from './details/JournalSchedule';
import { hasJournalSourceContent, JournalSource } from './details/JournalSource';
import { JournalHistory } from './details/JournalHistory';
import { JournalRecord } from './details/JournalRecord';

export function JournalDetailsView({
  chrome,
  isLoading,
  details,
  onBack,
}: Pick<JournalDetailsViewModel, 'isLoading' | 'details' | 'onBack'> & {
  chrome: ScreenNavChrome;
}) {
  const personAccountLabels = usePersonAccountDisplayLabels();
  const entries = useMemo(() => {
    if (!details) return undefined;
    const labelItem = (item: JournalSplitItemViewModel) => {
      const name = personAccountLabels.get(item.accountId)?.journal;
      return name ? { ...item, accountName: name } : item;
    };
    return {
      ...details.entries,
      credits: details.entries.credits.map(labelItem),
      debits: details.entries.debits.map(labelItem),
      balanceItems: details.entries.balanceItems.map(labelItem),
      groups: details.entries.groups.map(group => ({
        ...group,
        items: group.items.map(labelItem),
      })),
    };
  }, [details, personAccountLabels]);
  if (isLoading) {
    return (
      <ScreenWithChrome chrome={chrome} scrollable={false}>
        <LoadingView loading={true} />
      </ScreenWithChrome>
    );
  }

  if (!details || !entries) {
    return (
      <ScreenWithChrome chrome={chrome} scrollable={false}>
        <EmptyStateView
          title={AppConfig.strings.journalDetails.missing}
          icon={Icon.Error}
          primaryActionLabel={AppConfig.strings.journalDetails.back}
          onPrimaryAction={onBack}
        />
      </ScreenWithChrome>
    );
  }

  const hasSplitAction = Boolean(
    details.peopleActions?.splitLabel && details.peopleActions.onSplitWithPeople,
  );
  const hasSettleAction = Boolean(
    details.peopleActions?.settlePersonName && details.peopleActions.onSettleWithPerson,
  );
  const hasSource = hasJournalSourceContent(details.source);
  const hasGroupedDetails = hasSplitAction || hasSettleAction || hasSource;

  return (
    <ScreenWithChrome
      chrome={chrome}
      scrollable
      scrollViewProps={{ testID: 'journal-details-scroll' }}
    >
      <Box padding="lg" paddingBottom="xxxl">
        <Stack gap="lg">
          <JournalSummary
            journalId={details.journalId}
            summary={details.summary}
            entries={entries}
          />
          <JournalNote note={details.note} />
          {details.planned && <JournalPlannedActions planned={details.planned} />}
          <JournalEntries entries={entries} />
          {hasGroupedDetails ? (
            <ListGroup testID="journal-details-actions-group">
              {hasSplitAction ? (
                <ListRow
                  leading={<IconTile icon={Icon.Handshake} tint="primary" />}
                  title={details.peopleActions!.splitLabel!}
                  subtitle="Divide shares or track who owes what"
                  chevron
                  onPress={details.peopleActions!.onSplitWithPeople}
                  testID="journal-split-people-button"
                />
              ) : null}
              {hasSettleAction ? (
                <ListRow
                  leading={<IconTile icon={Icon.CheckCircle} tint="income" />}
                  title={`Settle up with ${details.peopleActions!.settlePersonName}`}
                  subtitle="Record repayment or close open items"
                  chevron
                  onPress={details.peopleActions!.onSettleWithPerson}
                  testID="journal-settle-person-button"
                />
              ) : null}
              {hasSource ? <JournalSource source={details.source} embedded /> : null}
            </ListGroup>
          ) : null}
          <JournalAccountingIssues evaluation={details.balanceEvaluation} />
          <JournalBudgetImpact budget={details.budget} />
          {details.schedule && <JournalSchedule schedule={details.schedule} />}
          <JournalHistory history={details.history} />
          <JournalRecord journalId={details.journalId} />
        </Stack>
      </Box>
    </ScreenWithChrome>
  );
}
