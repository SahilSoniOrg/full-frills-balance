import {
  AppButton,
  AppInput,
  AppText,
  ErrorStateView,
  Icon,
  IconButton,
  ListGroup,
  ListRow,
  LoadingView,
} from '@/src/components/core';
import { AppConfig, Size } from '@/src/constants';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { PRIVACY_NOTICE_STRINGS } from '@/src/constants/copy/domains/privacyNoticeStrings';
import { Stack } from '@/src/design-system';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { useAccountDevices } from '../hooks/useAccountDevices';
import {
  usePersonalizationViewModel,
  type PersonalizationViewModel,
} from '../hooks/usePersonalizationViewModel';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { CloudAuthCard } from '@/src/components/settings/CloudAuthCard';
import { CloudAccountSections, CloudAccountSheets } from './CloudAccountSections';
import { accountSpacesCopy } from '@/src/constants/copy/domains/accountSpacesCopy';
import { SettingsLayout } from './SettingsLayout';

interface PersonalizationSettingsViewProps {
  vm: PersonalizationViewModel;
  cloudVm?: CloudAccountViewModel;
}

export function PersonalizationSettingsView({ vm, cloudVm }: PersonalizationSettingsViewProps) {
  const { copyTone } = useCopyTone();
  const copy = accountSpacesCopy(copyTone);
  const devices = useAccountDevices();
  const editingMissingName = cloudVm?.session && cloudVm.profileChoice && !cloudVm.remoteName;
  const showGuidance =
    cloudVm?.session &&
    cloudVm.postAuthGuidance &&
    !cloudVm.isLoading &&
    !cloudVm.cloudError &&
    !cloudVm.error &&
    !cloudVm.publishTarget &&
    !cloudVm.signOutSheetOpen;
  const profileSubtitle = vm.profileError
    ? vm.profileError
    : cloudVm?.session
      ? (cloudVm.session.user.email ?? strings.profileConnected)
      : cloudVm && !cloudVm.isLoading
        ? strings.profileLocal
        : vm.profileStatus;
  return (
    <>
      <SettingsLayout
        title={copy.account}
        headerActions={
          cloudVm?.session ? (
            <IconButton
              name={Icon.Eject}
              size={Size.iconSm}
              variant="surface"
              disabled={cloudVm.isSigningOut}
              onPress={() => void cloudVm.requestSignOut()}
              accessibilityLabel={strings.signOut}
              testID="cloud-account-sign-out"
            />
          ) : undefined
        }
      >
        <Stack gap="md">
          {(cloudVm?.session || cloudVm?.authMode !== 'signUp' || cloudVm.confirmationPending) && (
            <ListGroup variant="plain" header={copy.account} focusId="profile">
              <ListRow
                focusId="profile-name"
                icon={Icon.User}
                title={cloudVm?.session ? copy.nameShared : copy.nameLocal}
                subtitle={profileSubtitle}
              >
                {!editingMissingName && (
                  <Stack gap="sm">
                    <AppInput
                      value={vm.draftName}
                      onChangeText={vm.setDraftName}
                      onBlur={cloudVm?.session ? undefined : () => vm.commitName('device')}
                      onSubmitEditing={() => vm.commitName(cloudVm?.session ? 'account' : 'device')}
                      placeholder={AppConfig.strings.settings.personalization.yourName}
                    />
                    {cloudVm?.session && vm.isDirty && (
                      <>
                        <AppButton
                          size="sm"
                          variant="primary"
                          disabled={vm.isSaving}
                          loading={vm.isSaving}
                          onPress={() => vm.commitName('account')}
                          testID="profile-name-save"
                        >
                          {copy.save}
                        </AppButton>
                        {vm.canSaveLocalFallback && (
                          <AppButton
                            size="sm"
                            variant="secondary"
                            disabled={vm.isSaving}
                            onPress={() => vm.commitName('device')}
                            testID="profile-name-save-device"
                          >
                            {copy.saveDeviceOnly}
                          </AppButton>
                        )}
                      </>
                    )}
                  </Stack>
                )}
              </ListRow>
            </ListGroup>
          )}
          {cloudVm && (
            <Stack gap="md">
              <LoadingView loading={cloudVm.isLoading} variant="inline" />
              {cloudVm.error && (
                <ErrorStateView variant="inline" message={cloudVm.error} onRetry={cloudVm.retry} />
              )}
              {cloudVm.configured && !cloudVm.isLoading && !cloudVm.session && (
                <>
                  <CloudAuthCard {...cloudVm} compact />
                  {cloudVm.authError && (
                    <ErrorStateView variant="inline" message={cloudVm.authError} />
                  )}
                </>
              )}
              {cloudVm.session && cloudVm.cloudError && !cloudVm.isLoading && (
                <ErrorStateView
                  variant="inline"
                  message={
                    cloudVm.cloudErrorRevoked
                      ? strings.installationRevokedError
                      : cloudVm.enrollment
                        ? strings.cloudLoadFailed
                        : copy.enrollmentFailed
                  }
                  onRetry={cloudVm.cloudErrorRevoked ? undefined : cloudVm.retry}
                />
              )}
              {cloudVm.session && <CloudAccountSections vm={cloudVm} />}
            </Stack>
          )}
          {showGuidance && cloudVm && (
            <Stack gap="sm">
              <AppText>{copy.signedInSpaces}</AppText>
              <AppButton
                testID="account-manage-spaces"
                onPress={() => {
                  cloudVm.dismissPostAuthGuidance();
                  AppNavigation.toManageSpaces();
                }}
              >
                {copy.manageSpaces}
              </AppButton>
              <AppButton variant="ghost" onPress={cloudVm.dismissPostAuthGuidance}>
                {strings.postAuthNotNow}
              </AppButton>
            </Stack>
          )}
          <ListGroup variant="plain">
            {!showGuidance && (
              <ListRow
                icon={Icon.Briefcase}
                title={copy.manageSpaces}
                subtitle={
                  cloudVm?.session && !cloudVm.cloudError
                    ? copy.signedInSpaces
                    : copy.spacesDescription
                }
                onPress={() => AppNavigation.toManageSpaces()}
                testID="account-manage-spaces"
              />
            )}
            <ListRow
              focusId="devices"
              icon={Icon.Settings}
              title={copy.devices}
              subtitle={
                devices.status === 'ready'
                  ? strings.settingsDevicesCount(devices.count)
                  : devices.status === 'loading' || devices.status === 'unknown'
                    ? copy.checkingDevices
                    : devices.status === 'signed_out' || devices.status === 'unavailable'
                      ? strings.settingsThisDeviceOnly
                      : copy.devicesUnavailable
              }
              onPress={AppNavigation.toDeviceSettings}
              testID="profile-devices-sessions"
            />
            <ListRow
              focusId="privacy-notice"
              icon={Icon.Document}
              title={PRIVACY_NOTICE_STRINGS.title}
              subtitle={PRIVACY_NOTICE_STRINGS.subtitle}
              onPress={vm.onOpenPrivacyNotice}
              testID="settings-privacy-notice"
            />
          </ListGroup>
        </Stack>
      </SettingsLayout>
      {cloudVm && <CloudAccountSheets vm={cloudVm} />}
    </>
  );
}

export default function PersonalizationSettingsScreen() {
  return (
    <PersonalizationSettingsView
      vm={usePersonalizationViewModel()}
      cloudVm={useCloudAccountViewModel()}
    />
  );
}
