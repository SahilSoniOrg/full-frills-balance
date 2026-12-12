import { ListGroup, ListRow, Icon, AppInput } from '@/src/components/core';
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

interface PersonalizationSettingsViewProps {
  vm: PersonalizationViewModel;
}

export function PersonalizationSettingsView({ vm }: PersonalizationSettingsViewProps) {
  return (
    <SettingsLayout title={AppConfig.strings.settings.sections.profile}>
      <ListGroup variant="plain" header={AppConfig.strings.settings.sections.profile}>
        <ListRow
          focusId="profile-name"
          icon={Icon.User}
          title={AppConfig.strings.settings.personalization.yourName}
          subtitle={
            vm.profileError ||
            vm.profileStatus ||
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
        {isSupabaseConfigured() && (
          <ListRow
            focusId="cloud-account"
            icon={Icon.Refresh}
            title={CLOUD_ACCOUNT_STRINGS.title}
            subtitle={CLOUD_ACCOUNT_STRINGS.searchDescription}
            onPress={AppNavigation.toCloudAccount}
            testID="profile-cloud-account"
          />
        )}
        <ListRow
          focusId="devices"
          icon={Icon.Settings}
          title={AppConfig.strings.settings.sections.devicesAndSessions}
          subtitle={AppConfig.strings.settings.hub.devicesDescription}
          onPress={AppNavigation.toDeviceSettings}
          testID="profile-devices-sessions"
        />
      </ListGroup>
    </SettingsLayout>
  );
}

export default function PersonalizationSettingsScreen() {
  const vm = usePersonalizationViewModel();
  return <PersonalizationSettingsView vm={vm} />;
}
