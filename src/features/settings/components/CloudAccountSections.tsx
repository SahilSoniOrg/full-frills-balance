import {
  AppButton,
  AppCard,
  AppInput,
  AppText,
  Badge,
  EmptyStateView,
  ErrorStateView,
  Icon,
  ListGroup,
  ListRow,
  PersonAvatar,
  PressScaleTouchable,
} from '@/src/components/core';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Box, Stack } from '@/src/design-system';
import {
  disambiguatedDeviceLabel,
  formatDeviceLastActive,
  formatDevicePlatform,
  formatSyncSubtitle,
} from '@/src/features/settings/utils/formatSyncSubtitle';
import type {
  CloudAccountViewModel,
  UnifiedCloudWorkplace,
} from '../hooks/useCloudAccountViewModel';
import { PublishDisclosureSheet, SignOutReviewSheet } from './SyncSafetySheets';
import { WorkplaceSyncStatusBanners } from './WorkplaceSyncStatusBanners';

function formatWorkplaceSubtitle(item: UnifiedCloudWorkplace): string {
  if (!item.isOnThisDevice) {
    return `${item.defaultCurrencyCode} · ${strings.cloudOnlyBadge}`;
  }
  const summary = item.localSummary;
  if (!summary) return item.defaultCurrencyCode;
  const isPublished = summary.cloudWorkplaceId !== null;
  if (isPublished) {
    return `${item.defaultCurrencyCode} · ${formatSyncSubtitle(item.liveStatus?.health ?? (summary.lastSyncError ? 'error' : summary.lastSyncedAt === null ? 'never_synced' : 'synced'), item.liveStatus ? item.liveStatus.lastSyncedAt : summary.lastSyncedAt)}`;
  }
  if (summary.syncPausedReason === 'cloud_expired') {
    return `${item.defaultCurrencyCode} · ${strings.cloudExpiredStatusLabel}`;
  }
  return `${item.defaultCurrencyCode} · ${strings.localOnlyBadge}`;
}

export function CloudAccountSections({
  vm,
  showDevices = true,
}: {
  vm: CloudAccountViewModel;
  showDevices?: boolean;
}) {
  const pendingDeletions = vm.pendingDeletionWorkplaces ?? [];
  const activeLocal = vm.unifiedWorkplaces.find(
    item => item.isActive && item.isOnThisDevice && !item.isSynced,
  );
  return (
    <Stack gap="md">
      <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
        <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="md">
          <PersonAvatar name={vm.remoteName || vm.userName} />
          <Stack gap="xs" flex={1}>
            <AppText variant="caption" color="secondary">
              {strings.signedInAs}
            </AppText>
            <AppText variant="subheading" numberOfLines={1}>
              {vm.remoteName || vm.userName}
            </AppText>
            <AppText variant="bodySmall" color="secondary" numberOfLines={1}>
              {vm.session?.user.email}
            </AppText>
          </Stack>
          <AppButton
            variant="secondary"
            size="sm"
            disabled={vm.isSigningOut}
            onPress={() => void vm.requestSignOut()}
            testID="cloud-account-sign-out"
          >
            {strings.signOut}
          </AppButton>
        </Box>
      </AppCard>

      {vm.profileUnavailable && (
        <ErrorStateView variant="inline" message={strings.profileStatusFailed} onRetry={vm.retry} />
      )}
      {!vm.profileChoice && vm.profileError && (
        <AppText variant="bodySmall" color="error">
          {vm.profileError}
        </AppText>
      )}
      {vm.profileChoice && (
        <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
          <Stack gap="sm">
            <AppText variant="bodySmall">
              {vm.remoteName ? strings.profileInlineDiffers(vm.remoteName) : strings.profileMissing}
            </AppText>
            {vm.profileError && (
              <AppText variant="bodySmall" color="error">
                {vm.profileError}
              </AppText>
            )}
            {vm.remoteName ? (
              <Box flexDirection="row" gap="xs">
                <AppButton
                  size="sm"
                  variant="secondary"
                  disabled={vm.profileBusy}
                  onPress={() => void vm.chooseProfileName('account')}
                >
                  {strings.profileInlineUseAccount(vm.remoteName)}
                </AppButton>
                <AppButton
                  size="sm"
                  variant="secondary"
                  disabled={vm.profileBusy}
                  onPress={() => void vm.chooseProfileName('device')}
                >
                  {strings.profileInlineKeepLocal}
                </AppButton>
              </Box>
            ) : (
              <>
                <AppInput
                  label={strings.profileNameLabel}
                  value={vm.profileName}
                  onChangeText={vm.setProfileName}
                  testID="cloud-profile-name"
                />
                <AppButton
                  disabled={vm.profileBusy}
                  onPress={() => void vm.chooseProfileName('entered')}
                >
                  {strings.profileSave}
                </AppButton>
              </>
            )}
          </Stack>
        </AppCard>
      )}
      {vm.postAuthGuidance && !vm.isLoading && !vm.cloudError && (
        <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
          <Stack gap="sm">
            <AppText variant="bodySmall">
              {vm.unifiedWorkplaces.some(item => item.cloudWorkplaceId)
                ? strings.postAuthChooseSpace
                : activeLocal
                  ? strings.postAuthSyncSpace(activeLocal.name)
                  : strings.postSignInNoSpacesSubtitle}
            </AppText>
            {activeLocal && !vm.unifiedWorkplaces.some(item => item.cloudWorkplaceId) && (
              <AppButton size="sm" onPress={() => vm.selectPostAuthWorkplace(activeLocal)}>
                {strings.postAuthTurnOnSync}
              </AppButton>
            )}
            <AppButton size="sm" variant="ghost" onPress={vm.dismissPostAuthGuidance}>
              {strings.postAuthNotNow}
            </AppButton>
          </Stack>
        </AppCard>
      )}
      <AppText variant="bodySmall" color="secondary">
        {strings.spacesStayLocal}
      </AppText>
      {vm.cloudError && (
        <ErrorStateView
          variant="inline"
          message={`${strings.cloudLoadFailed} ${vm.cloudError}`}
          onRetry={vm.retry}
        />
      )}
      {showDevices && vm.devicesError && (
        <ErrorStateView
          variant="inline"
          message={`${strings.devicesLoadFailed} ${vm.devicesError}`}
          onRetry={() => void vm.retryDevices()}
        />
      )}
      <ListGroup variant="plain" header={strings.allWorkplacesTitle}>
        {vm.unifiedWorkplaces.map(item => {
          const summary = item.localSummary;
          const live = item.liveStatus;
          const isDeletionPending =
            (live?.syncPausedReason ?? summary?.syncPausedReason) === 'deletion_pending';
          const isCloudExpired =
            (live?.syncPausedReason ?? summary?.syncPausedReason) === 'cloud_expired';
          const lastSyncError = live?.lastSyncError ?? summary?.lastSyncError ?? null;
          const syncMode = live?.syncMode ?? summary?.syncMode ?? 'off';
          const isRowBusy = vm.busyRow?.id === item.id;
          const isLiveSyncing =
            Boolean(live?.isSyncing) || (isRowBusy && vm.busyRow?.action === 'sync');
          const pendingEdits = live?.pendingEditCount ?? 0;
          const issueCount = live?.openConflictCount ?? 0;
          const failedCount = live?.failedValidationCount ?? 0;
          const canSyncNow = item.isOnThisDevice && item.isSynced && syncMode === 'automatic';
          const subtitle = formatWorkplaceSubtitle(item);
          const rowTitle = item.isOnThisDevice ? (
            <PressScaleTouchable
              pressScale="subtle"
              onPress={() =>
                vm.postAuthGuidance ? vm.selectPostAuthWorkplace(item) : vm.openLocalWorkplace(item)
              }
              accessibilityRole="button"
              accessibilityLabel={`${item.name}, ${subtitle}`}
              testID={`cloud-workplace-open-${item.id}`}
            >
              <Box flexDirection="row" alignItems="center" gap="xs">
                <AppText
                  variant="body"
                  weight="semibold"
                  numberOfLines={1}
                  style={{ flexShrink: 1 }}
                >
                  {item.name}
                </AppText>
                {item.isActive && (
                  <Badge variant="primary" size="sm">
                    {strings.activeBadge}
                  </Badge>
                )}
              </Box>
              <AppText variant="caption" color="secondary" weight="medium">
                {subtitle}
              </AppText>
            </PressScaleTouchable>
          ) : (
            item.name
          );

          return (
            <ListRow
              key={item.id}
              icon={item.icon}
              title={rowTitle}
              subtitle={item.isOnThisDevice ? undefined : subtitle}
              trailing={
                !item.isOnThisDevice ? (
                  <AppButton
                    variant="secondary"
                    size="sm"
                    loading={isRowBusy && vm.busyRow?.action === 'download'}
                    disabled={vm.busyRow !== null}
                    onPress={() =>
                      vm.postAuthGuidance
                        ? vm.selectPostAuthWorkplace(item)
                        : void vm.downloadCloudWorkplace(
                            item.cloudWorkplaceId as typeof item.localWorkplaceId & string,
                            item.name,
                          )
                    }
                    testID={`cloud-workplace-download-${item.id}`}
                  >
                    {strings.download}
                  </AppButton>
                ) : !item.isSynced ? (
                  <AppButton
                    variant="secondary"
                    size="sm"
                    loading={isRowBusy && vm.busyRow?.action === 'publish'}
                    disabled={vm.busyRow !== null}
                    onPress={() =>
                      item.localWorkplaceId && vm.requestPublishWorkplace(item.localWorkplaceId)
                    }
                    testID={`cloud-workplace-publish-${item.id}`}
                  >
                    {strings.publish}
                  </AppButton>
                ) : (
                  <AppButton
                    variant="secondary"
                    size="sm"
                    loading={isLiveSyncing}
                    disabled={vm.busyRow !== null || !canSyncNow}
                    onPress={() =>
                      item.localWorkplaceId && void vm.syncWorkplaceNow(item.localWorkplaceId)
                    }
                    testID={`cloud-workplace-sync-${item.id}`}
                  >
                    {isDeletionPending
                      ? strings.refreshDeletionStatus
                      : lastSyncError
                        ? strings.retrySync
                        : strings.syncNow}
                  </AppButton>
                )
              }
              testID={`cloud-workplace-row-${item.id}`}
            >
              <Stack gap="xs">
                <Box flexDirection="row" alignItems="center" gap="xs" flexWrap="wrap">
                  {isLiveSyncing && (
                    <Badge variant="default" size="sm">
                      {strings.syncingBadge}
                    </Badge>
                  )}
                  {issueCount > 0 && (
                    <Badge variant="warning" size="sm">
                      {strings.conflictsBadge(issueCount)}
                    </Badge>
                  )}
                  {failedCount > 0 && (
                    <Badge variant="warning" size="sm">
                      {strings.failedEditsBadge(failedCount)}
                    </Badge>
                  )}
                  {pendingEdits > 0 && (
                    <Badge variant="default" size="sm">
                      {strings.pendingEditsBadge(pendingEdits)}
                    </Badge>
                  )}
                </Box>

                {item.isOnThisDevice && (
                  <WorkplaceSyncStatusBanners
                    syncPausedReason={
                      isCloudExpired || (item.isSynced && isDeletionPending)
                        ? (live?.syncPausedReason ?? summary?.syncPausedReason ?? null)
                        : null
                    }
                    cloudDeletionExpiresAt={
                      item.isSynced
                        ? (live?.cloudDeletionExpiresAt ?? summary?.cloudDeletionExpiresAt ?? null)
                        : null
                    }
                    lastSyncError={item.isSynced ? lastSyncError : null}
                    expiredTestID={`cloud-workplace-expired-${item.id}`}
                    deletionTestID={`cloud-workplace-deletion-pending-${item.id}`}
                  />
                )}
              </Stack>
            </ListRow>
          );
        })}
      </ListGroup>

      {!vm.isLoading && !vm.error && !vm.cloudError && vm.unifiedWorkplaces.length === 0 && (
        <EmptyStateView icon={Icon.Briefcase} title={strings.noWorkplaces} />
      )}

      {pendingDeletions.length > 0 && (
        <ListGroup variant="plain" header={strings.pendingDeletionsHeader}>
          {pendingDeletions.map(workplace => {
            const isRowBusy = vm.busyRow?.id === workplace.workplaceId;
            return (
              <ListRow
                key={workplace.workplaceId}
                icon={Icon.Delete}
                title={workplace.name}
                subtitle={
                  workplace.canRestore
                    ? `${workplace.defaultCurrencyCode} · ${strings.pendingDeletionDeadlineLabel(
                        new Date(workplace.deletionExpiresAt).toLocaleDateString(),
                      )}`
                    : `${workplace.defaultCurrencyCode} · ${strings.pendingDeletionExpiredLabel}`
                }
                trailing={
                  <AppButton
                    variant="secondary"
                    size="sm"
                    loading={isRowBusy && vm.busyRow?.action === 'restore'}
                    disabled={vm.busyRow !== null || !workplace.canRestore}
                    onPress={() => void vm.restoreCloudWorkplace(workplace.workplaceId)}
                    testID={`cloud-workplace-restore-${workplace.workplaceId}`}
                  >
                    {strings.restoreCloudWorkplace}
                  </AppButton>
                }
                testID={`cloud-workplace-pending-deletion-${workplace.workplaceId}`}
              />
            );
          })}
        </ListGroup>
      )}

      {showDevices && vm.devices.length > 0 && (
        <ListGroup variant="plain" header={strings.devicesTitle}>
          {vm.devices.map(device => {
            const displayName = disambiguatedDeviceLabel(device, vm.devices);
            const lastSeen = formatDeviceLastActive(device.updatedAt);
            return (
              <ListRow
                key={device.deviceId}
                icon={Icon.ShieldCheck}
                title={displayName}
                subtitle={`${formatDevicePlatform(device.platform)} · ${strings.deviceLastSeen(lastSeen)}`}
                trailing={
                  device.isCurrentDevice ? (
                    <Badge variant="primary" size="sm">
                      {strings.thisDeviceBadge}
                    </Badge>
                  ) : null
                }
                testID={`cloud-device-row-${device.deviceId}`}
              />
            );
          })}
        </ListGroup>
      )}
    </Stack>
  );
}

export function CloudAccountSheets({ vm }: { vm: CloudAccountViewModel }) {
  return (
    <>
      <PublishDisclosureSheet
        visible={vm.publishTarget !== null}
        workplaceName={vm.publishTarget?.name ?? ''}
        busy={vm.busyRow?.action === 'publish'}
        onOpenPrivacyPolicy={vm.openPrivacyPolicy}
        onConfirm={() => void vm.confirmPublishWorkplace()}
        onClose={vm.closePublishSheet}
      />

      <SignOutReviewSheet
        visible={vm.signOutSheetOpen}
        summary={vm.signOutSummary}
        warning={vm.signOutWarning}
        isSyncingBefore={vm.isSyncingBeforeSignOut}
        isSigningOut={vm.isSigningOut}
        onSyncBefore={() => void vm.syncBeforeSignOut()}
        onExport={vm.openExportBackup}
        onConfirm={() => void vm.confirmSignOut()}
        onClose={vm.closeSignOutSheet}
      />
    </>
  );
}
