import { useCallback } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Device from 'expo-device';
import { AppButton, ListGroup, ListRow, Icon, AppText } from '@/src/components/core';
import { AppConfig } from '@/src/constants';
import { Box } from '@/src/design-system';
import {
  disambiguatedDeviceLabel,
  formatDeviceRegistrationDate,
  formatDevicePlatform,
} from '@/src/features/settings/utils/formatSyncSubtitle';
import {
  refreshAccountDevices,
  useAccountDevices,
} from '@/src/features/settings/hooks/useAccountDevices';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import { deviceCopy } from './deviceCopy';

export function DeviceSettingsView() {
  const state = useAccountDevices();
  const { copyTone } = useCopyTone();
  const strings = deviceCopy(copyTone);
  useFocusEffect(
    useCallback(() => {
      void refreshAccountDevices();
    }, []),
  );
  const others =
    state.status === 'ready' ? state.devices.filter(device => !device.isCurrentDevice) : [];
  return (
    <SettingsLayout title={AppConfig.strings.settings.sections.devicesAndSessions}>
      <ListGroup variant="plain" header={strings.thisDevice} focusId="devices">
        <ListRow
          focusId="local-device"
          icon={Icon.Settings}
          title={Device.deviceName || Device.modelName || strings.localName}
          subtitle={`${formatDevicePlatform(Platform.OS)} · ${strings.localPreferences}`}
          disabled
        />
      </ListGroup>
      <ListGroup variant="plain" header={strings.otherDevices}>
        {state.status === 'ready' &&
          others.map(device => (
            <ListRow
              key={device.deviceId}
              icon={Icon.ShieldCheck}
              title={disambiguatedDeviceLabel(device, state.devices)}
              subtitle={`${formatDevicePlatform(device.platform)} · ${strings.registered(formatDeviceRegistrationDate(device.updatedAt))}`}
            />
          ))}
      </ListGroup>
      <Box paddingHorizontal="md" gap="md">
        <AppText variant="caption" color="secondary" accessibilityLiveRegion="polite">
          {state.status === 'unknown' || state.status === 'loading'
            ? strings.loading
            : state.status === 'signed_out'
              ? strings.signedOut
              : state.status === 'unavailable'
                ? strings.unavailable
                : state.status === 'error'
                  ? strings.error
                  : others.length === 0
                    ? strings.empty
                    : strings.note}
        </AppText>
        {state.status === 'error' && (
          <AppButton onPress={() => void refreshAccountDevices()}>{strings.retry}</AppButton>
        )}
      </Box>
    </SettingsLayout>
  );
}

export default DeviceSettingsView;
