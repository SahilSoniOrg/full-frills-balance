import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { ListGroup, ListRow, Icon, AppText } from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Box } from '@/src/design-system';
import {
  disambiguatedDeviceLabel,
  formatDeviceLastActive,
  formatDevicePlatform,
} from '@/src/features/settings/utils/formatSyncSubtitle';
import { cloudAuthService, isSupabaseConfigured, type EnrolledDevice } from '@/src/services/sync';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';

export function DeviceSettingsView() {
  const [signedIn, setSignedIn] = useState(false);
  const [devices, setDevices] = useState<EnrolledDevice[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let active = true;
    void (async () => {
      try {
        const session = await cloudAuthService.getSession();
        if (!active || !session) return;
        setSignedIn(true);
        const result = await cloudAuthService.listEnrolledDevices();
        const current = await cloudAuthService.getSession();
        if (active && current?.user.id === session.user.id) setDevices(result);
      } catch {
        if (active) setLoadFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  const others = devices.filter(device => !device.isCurrentDevice);
  return (
    <SettingsLayout title={AppConfig.strings.settings.sections.devicesAndSessions}>
      <ListGroup variant="plain" header="This Device" focusId="devices">
        <ListRow
          focusId="local-device"
          icon={Icon.Settings}
          title={Device.deviceName || Device.modelName || 'This device'}
          subtitle={`${formatDevicePlatform(Platform.OS)} · Preferences here apply only to this installation.`}
          disabled
        />
      </ListGroup>
      <ListGroup variant="plain" header={strings.devicesOtherSectionTitle}>
        {others.map(device => (
          <ListRow
            key={device.deviceId}
            icon={Icon.ShieldCheck}
            title={disambiguatedDeviceLabel(device, devices)}
            subtitle={`${formatDevicePlatform(device.platform)} · ${strings.deviceLastSeen(formatDeviceLastActive(device.updatedAt))}`}
          />
        ))}
      </ListGroup>
      <Box paddingHorizontal="md">
        <AppText variant="caption" color="secondary">
          {loadFailed
            ? strings.devicesLoadFailed
            : !signedIn
              ? strings.devicesSignInHint
              : others.length
                ? strings.devicesRemovalNote
                : strings.devicesEmptyOther}
        </AppText>
      </Box>
    </SettingsLayout>
  );
}

export default DeviceSettingsView;
