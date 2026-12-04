import {
  AppSegmentedControl,
  AppText,
  Badge,
  Icon,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { WorkplaceEditorModal } from '@/src/components/workplace/WorkplaceEditorModal';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { CurrencySelector } from '@/src/features/accounts';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import {
  useWorkplaceSettingsViewModel,
  type WorkplaceSettingsViewModel,
} from '@/src/features/settings/hooks/useWorkplaceSettingsViewModel';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { useState } from 'react';

interface WorkplaceSettingsViewProps {
  vm: WorkplaceSettingsViewModel;
}

const SAFE_TO_SPEND_OPTIONS = [
  { id: 30, label: '30 Days' },
  { id: 60, label: '60 Days' },
  { id: 90, label: '90 Days' },
] as const;

export function WorkplaceSettingsView({ vm }: WorkplaceSettingsViewProps) {
  const strings = useAppStrings();
  const [isEditorVisible, setIsEditorVisible] = useState(false);
  const { activeWorkplace } = vm;
  const openConflictCount = vm.openConflictCount ?? 0;
  const showSyncConflictsRow = Boolean(vm.isWorkplaceSynced) || openConflictCount > 0;

  return (
    <>
      <SettingsLayout title={strings.settings.sections.workplace}>
        <AppText variant="caption" color="secondary">
          Switch or create {strings.settings.hubSections.workplaces.toLowerCase()} from the sidebar.
          These settings apply to the{' '}
          {strings.settings.hubSections.currentWorkplaceTitle.toLowerCase()}.
        </AppText>
        <ListGroup variant="plain" header={strings.settings.hubSections.currentWorkplaceTitle}>
          <ListRow
            focusId="active-workplace"
            icon={activeWorkplace.icon}
            title={activeWorkplace.name}
            subtitle={strings.settings.hubSections.currentWorkplaceDesc}
            onPress={() => setIsEditorVisible(true)}
            testID={`workplace-edit-${activeWorkplace.id}`}
          />
        </ListGroup>
        {showSyncConflictsRow && (
          <ListGroup variant="plain" header={SYNC_CONFLICTS_STRINGS.settingsSectionHeader}>
            <ListRow
              focusId="sync-conflicts"
              icon={Icon.Alert}
              title={SYNC_CONFLICTS_STRINGS.reviewRowTitle}
              subtitle={
                openConflictCount > 0
                  ? SYNC_CONFLICTS_STRINGS.reviewRowSubtitleOpen(openConflictCount)
                  : SYNC_CONFLICTS_STRINGS.reviewRowSubtitleEmpty
              }
              trailing={
                openConflictCount > 0 ? (
                  <Badge variant="warning" size="sm" testID="workplace-sync-conflicts-count">
                    {openConflictCount}
                  </Badge>
                ) : (
                  <ListRow.Value testID="workplace-sync-conflicts-count">0</ListRow.Value>
                )
              }
              chevron
              onPress={vm.onReviewSyncConflicts}
              testID="workplace-review-sync-conflicts"
            />
          </ListGroup>
        )}
        <ListGroup variant="plain" header={strings.settings.sections.moneyDefaults}>
          <ListRow
            focusId="auto-settle-people"
            icon={Icon.Handshake}
            title="Auto-settle People balances"
            subtitle="Automatically record non-cash transactions to offset amounts owed to you and amounts you owe for a person in the same currency"
            testID="auto-settle-people-toggle"
            trailing={
              <ListRow.Toggle
                value={vm.autoSettlePeopleBalances}
                onValueChange={vm.setAutoSettlePeopleBalances}
              />
            }
          />
          <ListRow
            focusId="currency"
            icon={Icon.Bank}
            title={strings.settings.currency.title}
            subtitle={strings.settings.currency.description}
            trailing={
              <CurrencySelector
                selectedCurrency={vm.workplaceCurrency}
                currencies={vm.currencies}
                onSelect={vm.onUpdateCurrency}
                title={strings.settings.currency.selectTitle}
              />
            }
          />
          <ListRow
            icon={Icon.TrendingUp}
            focusId="safe-to-spend-forecast"
            title={strings.settings.personalization.forecastTitle}
            subtitle={strings.settings.personalization.forecastDesc}
          >
            <AppSegmentedControl
              options={SAFE_TO_SPEND_OPTIONS}
              value={vm.safeToSpendDays}
              onChange={vm.setSafeToSpendDays}
              flex
              size="md"
              testID="safe-to-spend-horizon"
            />
          </ListRow>
        </ListGroup>
        <ListGroup variant="plain" header={strings.settings.sections.dangerZone}>
          <ListRow
            focusId="delete-workplace"
            icon={Icon.Delete}
            title={strings.settings.hubSections.deleteWorkplaceTitle}
            subtitle={strings.settings.hubSections.deleteWorkplaceDesc}
            onPress={vm.deleteWorkplace}
            destructive
            disabled={vm.deletingWorkplaceId !== null}
            testID={`workplace-delete-${activeWorkplace.id}`}
          />
        </ListGroup>
      </SettingsLayout>
      <WorkplaceEditorModal
        key={`${activeWorkplace.id}:${activeWorkplace.name}:${activeWorkplace.icon}`}
        visible={isEditorVisible}
        name={activeWorkplace.name}
        icon={activeWorkplace.icon}
        onClose={() => setIsEditorVisible(false)}
        onSave={async (name, icon) => {
          if (await vm.updateWorkplaceDetails(name, icon)) {
            setIsEditorVisible(false);
          }
        }}
      />
    </>
  );
}

export default function WorkplaceSettingsScreen() {
  const vm = useWorkplaceSettingsViewModel();
  return <WorkplaceSettingsView vm={vm} />;
}
