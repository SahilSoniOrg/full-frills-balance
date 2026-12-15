import {
  ListGroup,
  ListRow,
  Icon,
  AppInput,
  LoadingView,
  ErrorStateView,
} from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import {
  usePersonalizationViewModel,
  type PersonalizationViewModel,
} from '@/src/features/settings/hooks/usePersonalizationViewModel';
import { PRIVACY_NOTICE_STRINGS } from '@/src/constants/copy/domains/privacyNoticeStrings';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { isSupabaseConfigured } from '@/src/services/sync';
import { View } from 'react-native';
import { Stack } from '@/src/design-system';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';
import { CloudAuthCard } from '@/src/components/settings/CloudAuthCard';
import { CloudAccountSections, CloudAccountSheets } from './CloudAccountSections';

interface PersonalizationSettingsViewProps {
  vm: PersonalizationViewModel;
  cloudVm?: CloudAccountViewModel;
}

export function PersonalizationSettingsView({ vm, cloudVm }: PersonalizationSettingsViewProps) {
  return (
    <>
      <SettingsLayout title={AppConfig.strings.settings.sections.profile}>
        <ListGroup variant="plain" header={AppConfig.strings.settings.sections.profile}>
          <ListRow
            focusId="profile-name"
            icon={Icon.User}
            title={AppConfig.strings.settings.personalization.yourName}
            subtitle={
              vm.profileError ||
              (cloudVm?.session
                ? `${CLOUD_ACCOUNT_STRINGS.profileConnected} · ${cloudVm.session.user.email ?? ''}`
                : cloudVm && !cloudVm.isLoading
                  ? CLOUD_ACCOUNT_STRINGS.profileLocal
                  : vm.profileStatus) ||
              AppConfig.strings.settings.personalization.yourNameDesc
            }
            trailing={
              <View style={{ width: 140 }}>
                <AppInput
                  value={vm.draftName}
                  onChangeText={vm.setDraftName}
                  onBlur={vm.commitName}
                  onSubmitEditing={vm.commitName}
                  placeholder={AppConfig.strings.settings.personalization.yourName}
                  variant="minimal"
                  textAlign="right"
                />
              </View>
            }
          />
        </ListGroup>

        {isSupabaseConfigured() && cloudVm && (
          <ListGroup variant="plain" header={CLOUD_ACCOUNT_STRINGS.title} focusId="cloud-account">
            <Stack gap="md">
              <LoadingView loading={cloudVm.isLoading} variant="inline" />
              {cloudVm.error && (
                <ErrorStateView variant="inline" message={cloudVm.error} onRetry={cloudVm.retry} />
              )}
              {cloudVm.session ? (
                <CloudAccountSections vm={cloudVm} showDevices={false} />
              ) : !cloudVm.isLoading ? (
                <CloudAuthCard {...cloudVm} compact showSignUpName={false} />
              ) : null}
            </Stack>
          </ListGroup>
        )}

        <ListGroup variant="plain" header={AppConfig.strings.settings.sections.documents}>
          <ListRow
            focusId="privacy-notice"
            icon={Icon.Document}
            title={PRIVACY_NOTICE_STRINGS.title}
            subtitle={PRIVACY_NOTICE_STRINGS.subtitle}
            onPress={vm.onOpenPrivacyNotice}
            testID="settings-privacy-notice"
          />
        </ListGroup>

        <ListGroup variant="plain" header={AppConfig.strings.settings.sections.devicesAndSessions}>
          <ListRow
            focusId="devices"
            icon={Icon.Settings}
            title={AppConfig.strings.settings.sections.devicesAndSessions}
            subtitle={
              cloudVm?.session && !cloudVm.isLoading && !cloudVm.devicesError
                ? CLOUD_ACCOUNT_STRINGS.settingsDevicesCount(cloudVm.devices.length)
                : CLOUD_ACCOUNT_STRINGS.settingsThisDeviceOnly
            }
            onPress={AppNavigation.toDeviceSettings}
            testID="profile-devices-sessions"
          />
        </ListGroup>
      </SettingsLayout>
      {cloudVm && <CloudAccountSheets vm={cloudVm} />}
    </>
  );
}

export default function PersonalizationSettingsScreen() {
  const vm = usePersonalizationViewModel();
  const cloudVm = useCloudAccountViewModel();
  return <PersonalizationSettingsView vm={vm} cloudVm={cloudVm} />;
}
