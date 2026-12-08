import {
  AppButton,
  AppCard,
  AppInputField,
  AppText,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { LoadingView } from '@/src/components/shared/LoadingView';
import { EmptyStateView } from '@/src/components/shared/EmptyStateView';
import { ErrorStateView } from '@/src/components/shared/ErrorStateView';
import { Stack } from '@/src/design-system';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { formatSyncPausedSubtitle } from '@/src/features/settings/utils/formatSyncPausedSubtitle';
import type { LocalWorkplaceSummary } from '@/src/services/sync';
import { SettingsLayout } from './SettingsLayout';
import { WorkplaceSyncStatusBanners } from './WorkplaceSyncStatusBanners';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';

function formatWorkplaceSyncSubtitle(workplace: LocalWorkplaceSummary): string {
  return formatSyncPausedSubtitle({
    prefix: workplace.defaultCurrencyCode,
    syncMode: workplace.syncMode,
    syncPausedReason: workplace.syncPausedReason,
    lastSyncedAt: workplace.lastSyncedAt,
  });
}

export function CloudAccountView({ vm }: { vm: CloudAccountViewModel }) {
  const localIds = new Set(vm.localWorkplaces.map(item => item.workplaceId));
  const loading = vm.busyReason === 'load';
  const busy = vm.busyReason !== null;
  const pendingDeletions = vm.pendingDeletionWorkplaces ?? [];

  return (
    <SettingsLayout title={strings.title}>
      <Stack gap="md">
        <LoadingView loading={loading} variant="inline" />
        {vm.error && <ErrorStateView variant="inline" message={vm.error} onRetry={vm.retry} />}
        {!vm.configured ? (
          <EmptyStateView title={strings.notConfigured} />
        ) : !loading && !vm.session ? (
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
        ) : vm.session ? (
          <>
            <AppCard>
              <Stack gap="sm">
                <AppText>{vm.session.user.email}</AppText>
                <AppButton variant="secondary" disabled={busy} onPress={vm.signOut}>
                  {strings.signOut}
                </AppButton>
              </Stack>
            </AppCard>

            <ListGroup variant="plain" header={strings.localWorkplaces}>
              {vm.localWorkplaces.map(workplace => {
                const isPublished = workplace.cloudWorkplaceId !== null;
                const isDeletionPending = workplace.syncPausedReason === 'deletion_pending';
                const isCloudExpired = workplace.syncPausedReason === 'cloud_expired';
                const isIncarnationMismatch = workplace.syncPausedReason === 'incarnation_mismatch';
                const canSyncNow =
                  isPublished &&
                  workplace.syncMode === 'automatic' &&
                  !isIncarnationMismatch;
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
                    <WorkplaceSyncStatusBanners
                      syncPausedReason={
                        isCloudExpired ||
                        (isPublished && (isDeletionPending || isIncarnationMismatch))
                          ? workplace.syncPausedReason
                          : null
                      }
                      cloudDeletionExpiresAt={isPublished ? workplace.cloudDeletionExpiresAt : null}
                      lastSyncError={
                        isPublished && !isIncarnationMismatch ? workplace.lastSyncError : null
                      }
                      expiredTestID={`cloud-workplace-expired-${workplace.workplaceId}`}
                      deletionTestID={`cloud-workplace-deletion-pending-${workplace.workplaceId}`}
                      incarnationMismatchTestID={`cloud-workplace-incarnation-mismatch-${workplace.workplaceId}`}
                    />
                  </ListRow>
                );
              })}
            </ListGroup>
            {!loading && !vm.error && vm.localWorkplaces.length === 0 && (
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
            {!loading && !vm.error && vm.workplaces.length === 0 && (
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
        ) : null}
      </Stack>
    </SettingsLayout>
  );
}
export default function CloudAccountScreen() {
  return <CloudAccountView vm={useCloudAccountViewModel()} />;
}
