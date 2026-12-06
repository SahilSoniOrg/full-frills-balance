import { ListGroup, ListRow, Icon, AppText } from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { Box } from '@/src/design-system';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';

export function DeviceSettingsView() {
  return (
    <SettingsLayout title={AppConfig.strings.settings.sections.devicesAndSessions}>
      <ListGroup variant="plain" header="This Device" focusId="devices">
        <ListRow
          focusId="local-device"
          icon={Icon.Settings}
          title="Local device"
          subtitle="Preferences here apply only to this installation."
          disabled
        />
      </ListGroup>

      <Box paddingHorizontal="md">
        <AppText variant="caption" color="secondary">
          Device identity and the active workplace are managed automatically for this installation.
        </AppText>
      </Box>
    </SettingsLayout>
  );
}

export default DeviceSettingsView;
