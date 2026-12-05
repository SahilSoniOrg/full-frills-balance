import {
  AppButton,
  AppCard,
  AppSegmentedControl,
  AppText,
  Badge,
  Icon,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { WorkplaceEditorModal } from '@/src/components/workplace/WorkplaceEditorModal';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { SYNC_CONFLICTS_STRINGS } from '@/src/constants/copy/domains/syncConflictsStrings';
import { Stack } from '@/src/design-system';
import { CurrencySelector } from '@/src/features/accounts';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import {
  useWorkplaceSettingsViewModel,
  type WorkplaceSettingsViewModel,
} from '@/src/features/settings/hooks/useWorkplaceSettingsViewModel';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import type { SyncMode } from '@/src/services/sync';
import { useState } from 'react';

interface WorkplaceSettingsViewProps {
  vm: WorkplaceSettingsViewModel;
}

const SAFE_TO_SPEND_OPTIONS = [
  { id: 30, label: '30 Days' },
  { id: 60, label: '60 Days' },
  { id: 90, label: '90 Days' },
] as const;

const SYNC_MODE_OPTIONS = [
  { id: 'automatic', label: CLOUD_ACCOUNT_STRINGS.syncModeAutomatic },
  { id: 'off', label: CLOUD_ACCOUNT_STRINGS.syncModeOff },
] as const;

function formatSyncStatusSubtitle(vm: WorkplaceSettingsViewModel): string {
  const parts: string[] = [];
  if (vm.syncPausedReason === 'deletion_pending') {
    parts.push(CLOUD_ACCOUNT_STRINGS.deletionPendingStatusLabel);
  } else if (vm.syncPausedReason === 'cloud_expired') {
    parts.push(CLOUD_ACCOUNT_STRINGS.cloudExpiredStatusLabel);
  } else if (vm.syncMode === 'off') {
    parts.push(CLOUD_ACCOUNT_STRINGS.syncOffStatusLabel);
  } else if (vm.syncPausedReason === 'update_required') {
    parts.push(CLOUD_ACCOUNT_STRINGS.updateRequiredToSync);
  } else if (vm.syncPausedReason === 'auth_required') {
    parts.push(CLOUD_ACCOUNT_STRINGS.authRequiredToSync);
  }

  if (vm.lastSyncedAt !== null) {
    parts.push(CLOUD_ACCOUNT_STRINGS.lastSyncedLabel(new Date(vm.lastSyncedAt).toLocaleString()));
  } else {
    parts.push(CLOUD_ACCOUNT_STRINGS.neverSyncedLabel);
  }

  return parts.join(' · ');
}

export function WorkplaceSettingsView({ vm }: WorkplaceSettingsViewProps) {
  const strings = useAppStrings();
  const [isEditorVisible, setIsEditorVisible] = useState(false);
  const { activeWorkplace } = vm;
  const openConflictCount = vm.openConflictCount ?? 0;
  const isDeletionPending = vm.syncPausedReason === 'deletion_pending';
  const isCloudExpired = vm.syncPausedReason === 'cloud_expired';
  const showSyncSection = Boolean(vm.isWorkplaceSynced) || isCloudExpired || openConflictCount > 0;
  const canRetrySync =
    Boolean(vm.isWorkplaceSynced) &&
    vm.syncMode === 'automatic' &&
    vm.syncPausedReason !== 'update_required' &&
    !vm.isSyncing;
  const busyDeleting = vm.deletingWorkplaceId !== null;
  const formattedDeadline =
    vm.cloudDeletionExpiresAt != null
      ? new Date(vm.cloudDeletionExpiresAt).toLocaleDateString()
      : null;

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
        {showSyncSection && (
          <ListGroup variant="plain" header={SYNC_CONFLICTS_STRINGS.settingsSectionHeader}>
            {isCloudExpired && (
              <NoticeBanner
                tone="warning"
                message={CLOUD_ACCOUNT_STRINGS.cloudExpiredBanner}
                testID="workplace-cloud-expired-banner"
              />
            )}
            {vm.isWorkplaceSynced && (
              <>
                {isDeletionPending && (
                  <AppCard testID="workplace-deletion-pending-card">
                    <Stack gap="sm">
                      <NoticeBanner
                        tone="warning"
                        message={
                          formattedDeadline
                            ? CLOUD_ACCOUNT_STRINGS.deletionPendingBanner(formattedDeadline)
                            : CLOUD_ACCOUNT_STRINGS.deletionPendingBannerNoDate
                        }
                      />
                      <AppButton
                        variant="secondary"
                        disabled={vm.isRestoringCloud || vm.isSyncing}
                        onPress={() => void vm.onRestoreCloudWorkplace()}
                        testID="workplace-restore-cloud-button"
                      >
                        {CLOUD_ACCOUNT_STRINGS.restoreCloudWorkplace}
                      </AppButton>
                    </Stack>
                  </AppCard>
                )}
                <ListRow
                  focusId="workplace-sync-mode"
                  icon={Icon.Refresh}
                  title={CLOUD_ACCOUNT_STRINGS.syncModeTitle}
                  subtitle={
                    vm.syncMode === 'automatic'
                      ? CLOUD_ACCOUNT_STRINGS.syncModeAutomaticDesc
                      : CLOUD_ACCOUNT_STRINGS.syncModeOffDesc
                  }
                >
                  <AppSegmentedControl
                    options={SYNC_MODE_OPTIONS}
                    value={vm.syncMode}
                    onChange={mode => void vm.onChangeSyncMode(mode as SyncMode)}
                    flex
                    size="md"
                    testID="workplace-sync-mode-control"
                  />
                </ListRow>
                <ListRow
                  focusId="workplace-sync-status"
                  icon={vm.lastSyncError || isDeletionPending ? Icon.Alert : Icon.Check}
                  title={CLOUD_ACCOUNT_STRINGS.syncStatusTitle}
                  subtitle={formatSyncStatusSubtitle(vm)}
                  trailing={
                    <AppButton
                      variant="secondary"
                      disabled={!canRetrySync}
                      onPress={() => void vm.onRetrySync()}
                      testID="workplace-sync-retry-button"
                    >
                      {isDeletionPending
                        ? CLOUD_ACCOUNT_STRINGS.refreshDeletionStatus
                        : vm.lastSyncError
                          ? CLOUD_ACCOUNT_STRINGS.retrySync
                          : CLOUD_ACCOUNT_STRINGS.syncNow}
                    </AppButton>
                  }
                  disabled
                  testID="workplace-sync-status-row"
                >
                  {vm.lastSyncError && (
                    <NoticeBanner
                      tone="warning"
                      message={CLOUD_ACCOUNT_STRINGS.syncErrorPrefix(vm.lastSyncError)}
                    />
                  )}
                </ListRow>
              </>
            )}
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
          {vm.isWorkplaceSynced ? (
            <>
              <ListRow
                focusId="remove-workplace-from-device"
                icon={Icon.Delete}
                title={CLOUD_ACCOUNT_STRINGS.removeFromDeviceTitle}
                subtitle={CLOUD_ACCOUNT_STRINGS.removeFromDeviceDesc}
                onPress={vm.removeFromThisDevice}
                destructive
                disabled={busyDeleting}
                testID={`workplace-remove-device-${activeWorkplace.id}`}
              />
              <ListRow
                focusId="delete-workplace-cloud"
                icon={Icon.Delete}
                title={CLOUD_ACCOUNT_STRINGS.deleteFromCloudAndDeviceTitle}
                subtitle={CLOUD_ACCOUNT_STRINGS.deleteFromCloudAndDeviceDesc}
                onPress={() => void vm.requestCloudDeletionReview()}
                destructive
                disabled={busyDeleting}
                testID={`workplace-delete-cloud-${activeWorkplace.id}`}
              />
              {vm.cloudDeleteReview && (
                <AppCard testID="workplace-cloud-delete-review">
                  <Stack gap="sm">
                    <AppText variant="subheading">
                      {CLOUD_ACCOUNT_STRINGS.cloudDeleteReviewTitle}
                    </AppText>
                    <AppText variant="bodySmall">
                      {CLOUD_ACCOUNT_STRINGS.cloudDeleteReviewBody(
                        activeWorkplace.name,
                        new Date(
                          vm.cloudDeleteReview.estimatedDeletionExpiresAt,
                        ).toLocaleDateString(),
                      )}
                    </AppText>
                    <AppText variant="bodySmall" testID="cloud-delete-deadline">
                      {CLOUD_ACCOUNT_STRINGS.cloudDeleteDeadlineLabel(
                        new Date(
                          vm.cloudDeleteReview.estimatedDeletionExpiresAt,
                        ).toLocaleDateString(),
                      )}
                    </AppText>
                    <AppText variant="bodySmall" testID="cloud-delete-pending-edits">
                      {CLOUD_ACCOUNT_STRINGS.cloudDeletePendingEditsCount(
                        vm.cloudDeleteReview.pendingEditCount,
                      )}
                    </AppText>
                    <AppText variant="bodySmall" testID="cloud-delete-conflicts">
                      {CLOUD_ACCOUNT_STRINGS.cloudDeleteConflictsCount(
                        vm.cloudDeleteReview.conflictCount,
                      )}
                    </AppText>
                    <AppButton
                      variant="destructive"
                      disabled={busyDeleting}
                      onPress={() => void vm.confirmCloudDeletion()}
                      testID="cloud-delete-confirm"
                    >
                      {CLOUD_ACCOUNT_STRINGS.cloudDeleteConfirmButton}
                    </AppButton>
                    <AppButton
                      variant="ghost"
                      disabled={busyDeleting}
                      onPress={vm.cancelCloudDeletion}
                      testID="cloud-delete-cancel"
                    >
                      {CLOUD_ACCOUNT_STRINGS.cancel}
                    </AppButton>
                  </Stack>
                </AppCard>
              )}
            </>
          ) : (
            <ListRow
              focusId="delete-workplace"
              icon={Icon.Delete}
              title={strings.settings.hubSections.deleteWorkplaceTitle}
              subtitle={strings.settings.hubSections.deleteWorkplaceDesc}
              onPress={vm.deleteWorkplace}
              destructive
              disabled={busyDeleting}
              testID={`workplace-delete-${activeWorkplace.id}`}
            />
          )}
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
