import {
  AppButton,
  AppText,
  ErrorStateView,
  Icon,
  ListGroup,
  ListRow,
  LoadingView,
  parseIconName,
} from '@/src/components/core';
import { SYNC_CONFLICTS_STRINGS as review } from '@/src/constants/copy/domains/syncConflictsStrings';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppConfig } from '@/src/constants';
import { Stack } from '@/src/design-system';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useObservable } from '@/src/hooks/useObservable';
import {
  retrySyncStatusObservation,
  syncHealthLabel,
  useGlobalSyncStatus,
  type WorkplaceSyncStatusSummary,
} from '@/src/hooks/useSyncStatus';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { workplaceService } from '@/src/services/WorkplaceService';
import { toast } from '@/src/services/feedback/alerts';
import { useLocalSearchParams } from 'expo-router';
import { useCloudAccountViewModel } from '../hooks/useCloudAccountViewModel';
import { accountSpacesCopy } from '@/src/constants/copy/domains/accountSpacesCopy';
import { useWorkplaceAccessMap, type WorkplaceAccess } from '@/src/contexts/WorkplaceAccessContext';
import { ownerAccessCopy } from '@/src/constants/copy/domains/ownerAccessCopy';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAccountSheets } from './CloudAccountSections';
import { SettingsLayout } from './SettingsLayout';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';

function spaceSyncLabel(status: WorkplaceSyncStatusSummary) {
  return status.health === 'conflicted' && status.recoveryCount
    ? review.recoveryCount(status.recoveryCount)
    : syncHealthLabel(status.health);
}

export default function ManageSpacesView() {
  const vm = useCloudAccountViewModel();
  const workplace = useOptionalWorkplace();
  const { copyTone } = useCopyTone();
  const copy = accountSpacesCopy(copyTone);
  const picker = AppConfig.strings.settings.workplacePicker;
  const sync = useGlobalSyncStatus();
  const accessById = useWorkplaceAccessMap();
  const accessCopy = ownerAccessCopy();
  const { spaceId } = useLocalSearchParams<{ spaceId?: string }>();
  const local = useObservable(() => workplaceService.observeAllWorkplaces(), [], []);
  const onDevice = vm.unifiedWorkplaces.filter(item => item.isOnThisDevice);
  const cloud = vm.unifiedWorkplaces.filter(item => !item.isOnThisDevice);
  const accessFor = (id: WorkplaceId, linked: boolean): WorkplaceAccess =>
    accessById.get(id) ?? (linked ? 'checking' : 'allowed');
  const accessLabel = (access: WorkplaceAccess) => {
    switch (access) {
      case 'checking':
        return accessCopy.checking;
      case 'owner_unknown':
        return accessCopy.ownerUnknown;
      case 'signed_out':
        return accessCopy.signedOut;
      case 'account_mismatch':
        return accessCopy.accountMismatch;
      case 'account_error':
        return accessCopy.accountError;
      default:
        return null;
    }
  };
  return (
    <>
      <SettingsLayout title={copy.manageSpaces}>
        <Stack gap="md">
          <AppText variant="bodySmall" color="secondary">
            {strings.spacesStayLocal}
          </AppText>
          <ListGroup variant="plain">
            <ListRow
              icon={Icon.Plus}
              title={picker.create}
              subtitle={picker.createSubtitle}
              disabled={workplace?.isSwitchingWorkplace}
              onPress={() =>
                AppNavigation.toAddWorkplace({
                  context: 'existing_workplace_entry',
                  origin: '/manage-spaces',
                })
              }
              testID="manage-spaces-create"
            />
            <ListRow
              icon={Icon.Save}
              title={picker.import}
              subtitle={picker.importSubtitle}
              disabled={workplace?.isSwitchingWorkplace}
              onPress={AppNavigation.toBackupRestore}
              testID="manage-spaces-restore"
            />
          </ListGroup>
          {sync.observation === 'loading' && <LoadingView loading variant="inline" />}
          {sync.observation === 'error' && (
            <ErrorStateView
              variant="inline"
              message={copy.syncUnavailable}
              onRetry={retrySyncStatusObservation}
            />
          )}
          {vm.error &&
            (vm.error === strings.installationRevokedError ? (
              <NoticeBanner tone="warning" message={vm.error} />
            ) : (
              <ErrorStateView variant="inline" message={vm.error} onRetry={vm.retry} />
            ))}
          {vm.cloudError &&
            (vm.cloudErrorRevoked ? (
              <NoticeBanner tone="warning" message={vm.cloudError} />
            ) : (
              <ErrorStateView
                variant="inline"
                message={`${strings.cloudLoadFailed} ${vm.cloudError}`}
                onRetry={vm.retry}
              />
            ))}
          {local.error && (
            <ErrorStateView variant="inline" message={local.error.message} onRetry={local.retry} />
          )}
          <ListGroup variant="plain" header={copy.onDevice}>
            {vm.session
              ? onDevice.map(item => {
                  const status =
                    sync.observation === 'ready'
                      ? sync.byWorkplace.get(item.localWorkplaceId!)
                      : undefined;
                  const linked = Boolean(
                    item.localSummary?.cloudWorkplaceId ||
                    item.localSummary?.cloudAccountUserId ||
                    item.localSummary?.hasPendingPublish ||
                    status?.isSynced ||
                    status?.health === 'owner_unknown',
                  );
                  const access = accessFor(item.localWorkplaceId!, linked);
                  const canPublish = access === 'allowed';
                  const subtitle =
                    (access !== 'checking' ? accessLabel(access) : null) ??
                    `${item.defaultCurrencyCode}${status ? ` · ${spaceSyncLabel(status)}` : ''}`;
                  return (
                    <ListRow
                      key={item.id}
                      icon={item.icon}
                      title={item.name}
                      subtitle={subtitle}
                      testID={`cloud-workplace-row-${item.id}`}
                      trailing={
                        <Stack gap="xs">
                          <AppButton
                            size="sm"
                            variant="secondary"
                            disabled={!workplace}
                            onPress={() => {
                              if (!workplace || !item.localWorkplaceId) return;
                              if (item.isActive) AppNavigation.toWorkplaceManagement();
                              else
                                void workplace
                                  .setWorkplaceId(item.localWorkplaceId)
                                  .then(() => AppNavigation.toDashboard())
                                  .catch(cause =>
                                    toast.error(
                                      cause instanceof Error ? cause.message : strings.error,
                                    ),
                                  );
                            }}
                            testID={`cloud-workplace-open-${item.id}`}
                          >
                            {item.isActive ? copy.manage : copy.open}
                          </AppButton>
                          {!item.isSynced && canPublish && (
                            <AppButton
                              size="sm"
                              variant="secondary"
                              disabled={vm.busyRow !== null}
                              onPress={() =>
                                item.localWorkplaceId &&
                                vm.requestPublishWorkplace(item.localWorkplaceId)
                              }
                              testID={`cloud-workplace-publish-${item.id}`}
                            >
                              {copy.enable}
                            </AppButton>
                          )}
                          {item.isActive && !!status?.totalIssueCount && (
                            <AppButton
                              size="sm"
                              variant="secondary"
                              onPress={AppNavigation.toSyncConflicts}
                            >
                              {copy.review}
                            </AppButton>
                          )}
                        </Stack>
                      }
                    />
                  );
                })
              : local.data.map(item => {
                  const status =
                    sync.observation === 'ready' ? sync.byWorkplace.get(item.id) : undefined;
                  const linked = Boolean(status?.isSynced || status?.health === 'owner_unknown');
                  const access = accessFor(item.id, linked);
                  return (
                    <ListRow
                      key={item.id}
                      icon={parseIconName(item.icon, Icon.Briefcase)}
                      title={item.name}
                      subtitle={
                        (access !== 'checking' ? accessLabel(access) : null) ??
                        (status ? spaceSyncLabel(status) : undefined)
                      }
                      trailing={
                        <AppButton
                          size="sm"
                          variant="secondary"
                          disabled={!workplace}
                          onPress={() => {
                            if (item.id === workplace?.workplaceId)
                              AppNavigation.toWorkplaceManagement();
                            else if (workplace)
                              void workplace
                                .setWorkplaceId(item.id)
                                .then(() => AppNavigation.toDashboard())
                                .catch(cause =>
                                  toast.error(
                                    cause instanceof Error ? cause.message : strings.error,
                                  ),
                                );
                          }}
                        >
                          {item.id === workplace?.workplaceId ? copy.manage : copy.open}
                        </AppButton>
                      }
                    />
                  );
                })}
          </ListGroup>
          <ListGroup variant="plain" header={copy.inCloud}>
            {vm.isLoading && <LoadingView loading variant="inline" />}
            {!vm.isLoading && !vm.session && (
              <ListRow
                icon={Icon.User}
                title={copy.signInForCloud}
                onPress={() => AppNavigation.toCloudAccount()}
              />
            )}
            {cloud.map(item => (
              <ListRow
                key={item.id}
                focusId={spaceId === item.id ? `space-${item.id}` : undefined}
                icon={item.icon}
                title={item.name}
                subtitle={item.defaultCurrencyCode}
                testID={`cloud-workplace-row-${item.id}`}
                trailing={
                  <AppButton
                    size="sm"
                    variant="secondary"
                    loading={vm.busyRow?.id === item.id && vm.busyRow.action === 'download'}
                    disabled={vm.busyRow !== null}
                    onPress={() =>
                      item.cloudWorkplaceId &&
                      void vm.downloadCloudWorkplace(
                        item.cloudWorkplaceId as NonNullable<typeof item.localWorkplaceId>,
                        item.name,
                      )
                    }
                    testID={`cloud-workplace-download-${item.id}`}
                  >
                    {strings.download}
                  </AppButton>
                }
              />
            ))}
          </ListGroup>
          {vm.pendingDeletionWorkplaces.length > 0 && (
            <ListGroup variant="plain" header={copy.deleted}>
              {vm.pendingDeletionWorkplaces.map(item => (
                <ListRow
                  key={item.workplaceId}
                  icon={Icon.Delete}
                  title={item.name}
                  subtitle={
                    item.canRestore
                      ? strings.pendingDeletionDeadlineLabel(
                          new Date(item.deletionExpiresAt).toLocaleDateString(),
                        )
                      : strings.pendingDeletionExpiredLabel
                  }
                  trailing={
                    <AppButton
                      size="sm"
                      variant="secondary"
                      disabled={!item.canRestore || vm.busyRow !== null}
                      loading={
                        vm.busyRow?.id === item.workplaceId && vm.busyRow.action === 'restore'
                      }
                      onPress={() => void vm.restoreCloudWorkplace(item.workplaceId)}
                      testID={`cloud-workplace-restore-${item.workplaceId}`}
                    >
                      {strings.restoreCloudWorkplace}
                    </AppButton>
                  }
                />
              ))}
            </ListGroup>
          )}
        </Stack>
      </SettingsLayout>
      <CloudAccountSheets vm={vm} />
    </>
  );
}
