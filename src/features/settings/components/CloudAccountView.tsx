import {
  AppButton,
  AppCard,
  AppInput,
  AppSegmentedControl,
  AppText,
  Badge,
  EmptyStateView,
  ErrorStateView,
  Icon,
  IconButton,
  ListGroup,
  ListRow,
  LoadingView,
  PressScaleTouchable,
} from '@/src/components/core';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Box, Stack } from '@/src/design-system';
import { formatSyncSubtitle } from '@/src/features/settings/utils/formatSyncSubtitle';
import { useTheme } from '@/src/hooks/use-theme';
import { useRef } from 'react';
import type { TextInput } from 'react-native';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
  type CloudAuthMode,
  type UnifiedCloudWorkplace,
} from '../hooks/useCloudAccountViewModel';
import { SettingsLayout } from './SettingsLayout';
import { PublishDisclosureSheet, SignOutReviewSheet } from './SyncSafetySheets';
import { WorkplaceSyncStatusBanners } from './WorkplaceSyncStatusBanners';

const AUTH_MODE_OPTIONS = [
  { id: 'signIn', label: strings.signIn },
  { id: 'signUp', label: strings.signUp },
] as const;

function formatWorkplaceSubtitle(item: UnifiedCloudWorkplace): string {
  if (!item.isOnThisDevice) {
    return `${item.defaultCurrencyCode} · ${strings.cloudOnlyBadge}`;
  }
  const summary = item.localSummary;
  if (!summary) return item.defaultCurrencyCode;
  const isPublished = summary.cloudWorkplaceId !== null;
  if (isPublished) {
    return `${item.defaultCurrencyCode} · ${formatSyncSubtitle(item.liveStatus?.health, item.liveStatus ? item.liveStatus.lastSyncedAt : summary.lastSyncedAt)}`;
  }
  if (summary.syncPausedReason === 'cloud_expired') {
    return `${item.defaultCurrencyCode} · ${strings.cloudExpiredStatusLabel}`;
  }
  return `${item.defaultCurrencyCode} · ${strings.localOnlyBadge}`;
}

export function CloudAccountView({ vm }: { vm: CloudAccountViewModel }) {
  const { theme } = useTheme();
  const passwordInputRef = useRef<TextInput>(null);
  const pendingDeletions = vm.pendingDeletionWorkplaces ?? [];

  return (
    <>
      <SettingsLayout title={strings.title}>
        <Stack gap="md">
          <LoadingView loading={vm.isLoading} variant="inline" />

          {vm.error && <ErrorStateView variant="inline" message={vm.error} onRetry={vm.retry} />}

          {!vm.configured ? (
            <EmptyStateView icon={Icon.Info} title={strings.notConfigured} />
          ) : !vm.isLoading && !vm.session ? (
            <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
              <Stack gap="md">
                <AppText variant="bodySmall" color="secondary">
                  {strings.authSubtitle}
                </AppText>

                {vm.confirmationPending && (
                  <AppText variant="bodySmall" color="secondary">
                    {strings.confirmationRequired}
                  </AppText>
                )}
                <AppText variant="bodySmall" color="secondary">
                  {strings.profileDisclosure}
                </AppText>
                {vm.authMode === 'signUp' && (
                  <AppInput
                    label={strings.profileNameLabel}
                    value={vm.profileName}
                    onChangeText={vm.setProfileName}
                    error={vm.profileError ?? undefined}
                    testID="cloud-profile-signup-name"
                  />
                )}
                <AppSegmentedControl
                  options={AUTH_MODE_OPTIONS}
                  value={vm.authMode}
                  onChange={mode => vm.setAuthMode(mode as CloudAuthMode)}
                  flex
                  size="md"
                  testID="cloud-auth-mode-toggle"
                />

                <AppInput
                  label={strings.email}
                  accessibilityLabel={strings.email}
                  placeholder={strings.emailPlaceholder}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  textContentType="emailAddress"
                  returnKeyType="next"
                  value={vm.email}
                  onChangeText={vm.setEmail}
                  onSubmitEditing={() => passwordInputRef.current?.focus()}
                  error={vm.emailError ?? undefined}
                  testID="cloud-auth-email-input"
                />

                <Box flexDirection="row" alignItems="flex-end" gap="xs">
                  <Box flex={1}>
                    <AppInput
                      ref={passwordInputRef}
                      label={strings.password}
                      accessibilityLabel={strings.password}
                      placeholder={strings.passwordPlaceholder}
                      secureTextEntry={!vm.showPassword}
                      textContentType={vm.authMode === 'signIn' ? 'password' : 'newPassword'}
                      returnKeyType="done"
                      value={vm.password}
                      onChangeText={vm.setPassword}
                      onSubmitEditing={() => void vm.submitAuth()}
                      error={vm.passwordError ?? undefined}
                      testID="cloud-auth-password-input"
                    />
                  </Box>
                  <IconButton
                    name={vm.showPassword ? Icon.EyeOff : Icon.Eye}
                    variant="clear"
                    iconColor={theme.textSecondary}
                    onPress={vm.toggleShowPassword}
                    accessibilityLabel={
                      vm.showPassword ? strings.hidePassword : strings.showPassword
                    }
                    testID="cloud-auth-toggle-password"
                  />
                </Box>

                <AppButton
                  loading={vm.isAuthSubmitting}
                  disabled={vm.isAuthSubmitting || !vm.email.trim() || !vm.password}
                  onPress={() => void vm.submitAuth()}
                  testID="cloud-auth-submit"
                >
                  {vm.authMode === 'signIn' ? strings.signIn : strings.signUp}
                </AppButton>

                <AppButton
                  variant="secondary"
                  disabled={vm.isAuthSubmitting || vm.isResettingPassword}
                  onPress={() => void vm.submitOAuth('google')}
                  testID="cloud-auth-google"
                >
                  {strings.continueWithGoogle}
                </AppButton>
                <AppButton
                  variant="secondary"
                  disabled={vm.isAuthSubmitting || vm.isResettingPassword}
                  onPress={() => void vm.submitOAuth('apple')}
                  testID="cloud-auth-apple"
                >
                  {strings.continueWithApple}
                </AppButton>

                {vm.authMode === 'signIn' && (
                  <Box alignItems="center">
                    <AppButton
                      variant="ghost"
                      size="sm"
                      loading={vm.isResettingPassword}
                      disabled={vm.isAuthSubmitting || vm.isResettingPassword}
                      onPress={() => void vm.requestPasswordReset()}
                      testID="cloud-auth-forgot-password"
                    >
                      {strings.forgotPassword}
                    </AppButton>
                  </Box>
                )}
              </Stack>
            </AppCard>
          ) : vm.session ? (
            <>
              <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
                <Box
                  flexDirection="row"
                  alignItems="center"
                  justifyContent="space-between"
                  gap="md"
                >
                  <Stack gap="xs" flex={1}>
                    <AppText variant="caption" color="secondary">
                      {strings.signedInAs}
                    </AppText>
                    <AppText variant="subheading" numberOfLines={1}>
                      {vm.remoteName || vm.userName}
                    </AppText>
                    <AppText variant="bodySmall" color="secondary" numberOfLines={1}>
                      {vm.session.user.email}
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
                <ErrorStateView
                  variant="inline"
                  message={strings.profileStatusFailed}
                  onRetry={vm.retry}
                />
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
                      {vm.remoteName ? strings.profileConflict : strings.profileMissing}
                    </AppText>
                    {vm.profileError && (
                      <AppText variant="bodySmall" color="error">
                        {vm.profileError}
                      </AppText>
                    )}
                    {vm.remoteName ? (
                      <>
                        <AppText variant="bodySmall">
                          {strings.profileDeviceName(vm.userName)}
                        </AppText>
                        <AppText variant="bodySmall">
                          {strings.profileAccountName(vm.remoteName)}
                        </AppText>
                        <AppButton
                          disabled={vm.profileBusy}
                          onPress={() => void vm.chooseProfileName('device')}
                        >
                          {strings.profileUseDevice}
                        </AppButton>
                        <AppButton
                          variant="secondary"
                          disabled={vm.profileBusy}
                          onPress={() => void vm.chooseProfileName('account')}
                        >
                          {strings.profileUseAccount}
                        </AppButton>
                      </>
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
              {vm.devicesError && (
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
                  const canSyncNow =
                    item.isOnThisDevice && item.isSynced && syncMode === 'automatic';
                  const subtitle = formatWorkplaceSubtitle(item);
                  const rowTitle = item.isOnThisDevice ? (
                    <PressScaleTouchable
                      pressScale="subtle"
                      onPress={() => vm.openLocalWorkplace(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.name}, ${subtitle}`}
                      testID={`cloud-workplace-open-${item.id}`}
                    >
                      <AppText variant="body" weight="semibold">
                        {item.name}
                      </AppText>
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
                              void vm.downloadCloudWorkplace(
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
                              item.localWorkplaceId &&
                              vm.requestPublishWorkplace(item.localWorkplaceId)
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
                              item.localWorkplaceId &&
                              void vm.syncWorkplaceNow(item.localWorkplaceId)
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
                          {item.isActive && (
                            <Badge variant="primary" size="sm">
                              {strings.activeBadge}
                            </Badge>
                          )}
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
                                ? (live?.cloudDeletionExpiresAt ??
                                  summary?.cloudDeletionExpiresAt ??
                                  null)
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

              {!vm.isLoading &&
                !vm.error &&
                !vm.cloudError &&
                vm.unifiedWorkplaces.length === 0 && (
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

              {vm.devices.length > 0 && (
                <ListGroup variant="plain" header={strings.devicesTitle}>
                  {vm.devices.map(device => {
                    const isRowBusy = vm.busyRow?.id === device.deviceId;
                    const displayName = device.deviceName || strings.unknownDeviceName;
                    const lastSeen = new Date(device.updatedAt).toLocaleDateString();
                    return (
                      <ListRow
                        key={device.deviceId}
                        icon={Icon.ShieldCheck}
                        title={displayName}
                        subtitle={`${device.platform} · ${strings.deviceLastSeen(lastSeen)}`}
                        trailing={
                          device.isCurrentDevice ? (
                            <Badge variant="primary" size="sm">
                              {strings.thisDeviceBadge}
                            </Badge>
                          ) : (
                            <AppButton
                              variant="destructive-outline"
                              size="sm"
                              loading={isRowBusy && vm.busyRow?.action === 'revoke'}
                              disabled={vm.busyRow !== null}
                              onPress={() => vm.revokeDevice(device)}
                              testID={`cloud-device-revoke-${device.deviceId}`}
                            >
                              {strings.revokeDevice}
                            </AppButton>
                          )
                        }
                        testID={`cloud-device-row-${device.deviceId}`}
                      />
                    );
                  })}
                </ListGroup>
              )}
            </>
          ) : null}
        </Stack>
      </SettingsLayout>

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

export default function CloudAccountScreen() {
  return <CloudAccountView vm={useCloudAccountViewModel()} />;
}
