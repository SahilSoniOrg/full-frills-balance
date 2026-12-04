import {
  AppButton,
  AppCard,
  AppInputField,
  AppSegmentedControl,
  AppText,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { LoadingView } from '@/src/components/shared/LoadingView';
import { EmptyStateView } from '@/src/components/shared/EmptyStateView';
import { ErrorStateView } from '@/src/components/shared/ErrorStateView';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { Stack } from '@/src/design-system';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import type { LocalWorkplaceSummary, SyncMode } from '@/src/services/sync';
import { SettingsLayout } from './SettingsLayout';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';

const SYNC_MODE_OPTIONS = [
  { id: 'automatic', label: strings.syncModeAutomatic },
  { id: 'off', label: strings.syncModeOff },
] as const;

function formatWorkplaceSyncSubtitle(workplace: LocalWorkplaceSummary): string {
  const parts: string[] = [workplace.defaultCurrencyCode];
  if (workplace.syncPausedReason === 'deletion_pending') {
    parts.push(strings.deletionPendingStatusLabel);
  } else if (workplace.syncPausedReason === 'cloud_expired') {
    parts.push(strings.cloudExpiredStatusLabel);
  } else if (workplace.syncMode === 'off') {
    parts.push(strings.syncOffStatusLabel);
  } else if (workplace.syncPausedReason === 'update_required') {
    parts.push(strings.updateRequiredToSync);
  } else if (workplace.syncPausedReason === 'auth_required') {
    parts.push(strings.authRequiredToSync);
  } else {
    parts.push(strings.synced);
  }

  if (workplace.lastSyncedAt !== null) {
    parts.push(strings.lastSyncedLabel(new Date(workplace.lastSyncedAt).toLocaleString()));
  } else {
    parts.push(strings.neverSyncedLabel);
  }

  return parts.join(' · ');
}

export function CloudAccountView({ vm }: { vm: CloudAccountViewModel }) {
  const localIds = new Set(vm.localWorkplaces.map(item => item.workplaceId));
  const pendingPublishWorkplace = vm.pendingPublishWorkplaceId
    ? vm.localWorkplaces.find(item => item.workplaceId === vm.pendingPublishWorkplaceId)
    : undefined;
  const busy = vm.loading || vm.signOutBusy;
  const pendingDeletions = vm.pendingDeletionWorkplaces ?? [];

  return (
    <SettingsLayout title={strings.title}>
      <Stack gap="md">
        <LoadingView loading={busy} variant="inline" />
        {vm.error && <ErrorStateView variant="inline" message={vm.error} onRetry={vm.retry} />}
        {vm.notice && <NoticeBanner tone="info" message={vm.notice} />}
        {!vm.configured ? (
          <EmptyStateView title={strings.notConfigured} />
        ) : !vm.session ? (
          <AppCard>
            <Stack gap="md">
              <AppInputField
                accessibilityLabel={strings.email}
                placeholder={strings.email}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={vm.email}
                onChangeText={vm.setEmail}
              />
              <AppInputField
                accessibilityLabel={strings.password}
                placeholder={strings.password}
                secureTextEntry
                value={vm.password}
                onChangeText={vm.setPassword}
              />
              <AppButton disabled={busy || !vm.email || !vm.password} onPress={vm.signIn}>
                {strings.signIn}
              </AppButton>
              <AppButton
                variant="secondary"
                disabled={busy || !vm.email || !vm.password}
                onPress={vm.signUp}
              >
                {strings.signUp}
              </AppButton>
            </Stack>
          </AppCard>
        ) : (
          <>
            <AppCard>
              <Stack gap="sm">
                <AppText>{vm.session.user.email}</AppText>
                {vm.enrollment && (
                  <>
                    <AppText>
                      {strings.userId}: {vm.enrollment.userId}
                    </AppText>
                    <AppText>
                      {strings.deviceId}: {vm.enrollment.deviceId}
                    </AppText>
                  </>
                )}
                <AppButton variant="secondary" disabled={busy} onPress={vm.signOut}>
                  {strings.signOut}
                </AppButton>
              </Stack>
            </AppCard>

            {vm.signOutReview && (
              <AppCard testID="cloud-sign-out-review">
                <Stack gap="sm">
                  <AppText variant="subheading">{strings.signOutReviewTitle}</AppText>
                  <AppText variant="bodySmall">{strings.signOutReviewBody}</AppText>
                  {vm.signOutReview.localOnlyWorkplaceCount > 0 && (
                    <NoticeBanner tone="warning" message={strings.signOutLocalOnlyWarning} />
                  )}
                  <AppText variant="bodySmall" testID="sign-out-local-only-count">
                    {strings.signOutLocalOnlyCount(vm.signOutReview.localOnlyWorkplaceCount)}
                  </AppText>
                  <AppText variant="bodySmall" testID="sign-out-pending-edits-count">
                    {strings.signOutPendingEditsCount(vm.signOutReview.pendingEditCount)}
                  </AppText>
                  <AppText variant="bodySmall" testID="sign-out-conflicts-count">
                    {strings.signOutConflictsCount(vm.signOutReview.conflictCount)}
                  </AppText>
                  <AppText variant="bodySmall" testID="sign-out-failed-uploads-count">
                    {strings.signOutFailedUploadsCount(vm.signOutReview.failedUploadCount)}
                  </AppText>
                  {vm.signOutWarning && <NoticeBanner tone="warning" message={vm.signOutWarning} />}
                  <AppButton
                    variant="secondary"
                    disabled={busy}
                    onPress={vm.openExportBackup}
                    testID="sign-out-export-backup"
                  >
                    {strings.signOutExportBackup}
                  </AppButton>
                  <AppButton
                    variant="secondary"
                    disabled={busy || vm.signOutReview.syncedWorkplaceCount === 0}
                    onPress={vm.syncBeforeSignOut}
                    testID="sign-out-sync-before"
                  >
                    {strings.signOutSyncBefore}
                  </AppButton>
                  <AppButton
                    variant="destructive"
                    disabled={busy}
                    onPress={vm.confirmSignOut}
                    testID="sign-out-confirm-reset"
                  >
                    {strings.signOutConfirmReset}
                  </AppButton>
                  <AppButton
                    variant="ghost"
                    disabled={busy}
                    onPress={vm.cancelSignOut}
                    testID="sign-out-cancel"
                  >
                    {strings.cancel}
                  </AppButton>
                </Stack>
              </AppCard>
            )}

            {pendingPublishWorkplace && (
              <AppCard>
                <Stack gap="sm">
                  <AppText variant="subheading">{strings.disclosureTitle}</AppText>
                  <AppText>{pendingPublishWorkplace.name}</AppText>
                  <AppText variant="bodySmall">{strings.disclosureBody}</AppText>
                  <AppButton variant="ghost" onPress={vm.openPrivacyPolicy}>
                    {strings.privacyPolicyLink}
                  </AppButton>
                  {!vm.uploadEnabled && (
                    <NoticeBanner tone="warning" message={strings.uploadGatedNotice} />
                  )}
                  <AppButton
                    disabled={busy || !vm.uploadEnabled}
                    onPress={vm.confirmPublishWorkplace}
                  >
                    {strings.confirmPublish}
                  </AppButton>
                  <AppButton
                    variant="secondary"
                    disabled={busy}
                    onPress={vm.cancelPublishWorkplace}
                  >
                    {strings.cancel}
                  </AppButton>
                </Stack>
              </AppCard>
            )}

            <ListGroup variant="plain" header={strings.localWorkplaces}>
              {vm.localWorkplaces.map(workplace => {
                const isPublished = workplace.cloudWorkplaceId !== null;
                const isDeletionPending = workplace.syncPausedReason === 'deletion_pending';
                const isCloudExpired = workplace.syncPausedReason === 'cloud_expired';
                const canSyncNow =
                  isPublished &&
                  workplace.syncMode === 'automatic' &&
                  workplace.syncPausedReason !== 'update_required';
                return (
                  <ListRow
                    key={workplace.workplaceId}
                    title={workplace.name}
                    subtitle={
                      isPublished
                        ? formatWorkplaceSyncSubtitle(workplace)
                        : isCloudExpired
                          ? `${workplace.defaultCurrencyCode} · ${strings.cloudExpiredStatusLabel}`
                          : workplace.defaultCurrencyCode
                    }
                    trailing={
                      !isPublished ? (
                        <AppButton
                          variant="secondary"
                          disabled={busy}
                          onPress={() => vm.requestPublishWorkplace(workplace.workplaceId)}
                        >
                          {strings.publish}
                        </AppButton>
                      ) : (
                        <AppButton
                          variant="secondary"
                          disabled={busy || !canSyncNow}
                          onPress={() => vm.syncWorkplaceNow(workplace.workplaceId)}
                        >
                          {isDeletionPending
                            ? strings.refreshDeletionStatus
                            : workplace.lastSyncError
                              ? strings.retrySync
                              : strings.syncNow}
                        </AppButton>
                      )
                    }
                    disabled
                  >
                    {isCloudExpired && (
                      <NoticeBanner
                        tone="warning"
                        message={strings.cloudExpiredBanner}
                        testID={`cloud-workplace-expired-${workplace.workplaceId}`}
                      />
                    )}
                    {isPublished && (
                      <Stack gap="xs">
                        {isDeletionPending && (
                          <NoticeBanner
                            tone="warning"
                            message={
                              workplace.cloudDeletionExpiresAt != null
                                ? strings.deletionPendingBanner(
                                    new Date(workplace.cloudDeletionExpiresAt).toLocaleDateString(),
                                  )
                                : strings.deletionPendingBannerNoDate
                            }
                            testID={`cloud-workplace-deletion-pending-${workplace.workplaceId}`}
                          />
                        )}
                        <AppSegmentedControl
                          options={SYNC_MODE_OPTIONS}
                          value={workplace.syncMode}
                          onChange={mode =>
                            vm.setWorkplaceSyncMode(workplace.workplaceId, mode as SyncMode)
                          }
                          flex
                          size="sm"
                          testID={`cloud-workplace-sync-mode-${workplace.workplaceId}`}
                        />
                        {workplace.lastSyncError && (
                          <NoticeBanner
                            tone="warning"
                            message={strings.syncErrorPrefix(workplace.lastSyncError)}
                          />
                        )}
                      </Stack>
                    )}
                  </ListRow>
                );
              })}
            </ListGroup>
            {!vm.loading && !vm.error && vm.localWorkplaces.length === 0 && (
              <EmptyStateView title={strings.noLocalWorkplaces} />
            )}

            <ListGroup variant="plain" header={strings.workplaces}>
              {vm.workplaces.map(workplace => {
                const isLocal = localIds.has(workplace.workplaceId);
                return (
                  <ListRow
                    key={workplace.workplaceId}
                    title={workplace.name}
                    subtitle={
                      isLocal
                        ? `${workplace.defaultCurrencyCode} · ${strings.onThisDevice}`
                        : workplace.defaultCurrencyCode
                    }
                    trailing={
                      !isLocal ? (
                        <AppButton
                          variant="secondary"
                          disabled={busy}
                          onPress={() => vm.downloadCloudWorkplace(workplace.workplaceId)}
                        >
                          {strings.download}
                        </AppButton>
                      ) : undefined
                    }
                    disabled
                  />
                );
              })}
            </ListGroup>
            {!vm.loading && !vm.error && vm.workplaces.length === 0 && (
              <EmptyStateView title={strings.noWorkplaces} />
            )}

            {pendingDeletions.length > 0 && (
              <ListGroup variant="plain" header={strings.pendingDeletionsHeader}>
                {pendingDeletions.map(workplace => (
                  <ListRow
                    key={workplace.workplaceId}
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
                        disabled={busy || !workplace.canRestore}
                        onPress={() => vm.restoreCloudWorkplace(workplace.workplaceId)}
                        testID={`cloud-workplace-restore-${workplace.workplaceId}`}
                      >
                        {strings.restoreCloudWorkplace}
                      </AppButton>
                    }
                    disabled
                    testID={`cloud-workplace-pending-deletion-${workplace.workplaceId}`}
                  />
                ))}
              </ListGroup>
            )}
          </>
        )}
      </Stack>
    </SettingsLayout>
  );
}
export default function CloudAccountScreen() {
  return <CloudAccountView vm={useCloudAccountViewModel()} />;
}
