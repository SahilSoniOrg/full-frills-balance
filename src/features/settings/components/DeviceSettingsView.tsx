import { confirm, toast } from '@/src/services/feedback/alerts';
import { cloudAuthService, type EnrolledDevice, type RemovedDevice } from '@/src/services/sync';
import { CLOUD_ACCOUNT_STRINGS as cloud } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useCallback, useRef, useState } from 'react';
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
  const busy = useRef(false);
  const [updating, setUpdating] = useState(false);
  const requestChange = (device: EnrolledDevice | RemovedDevice, name: string) => {
    if (state.status !== 'ready' || ('isCurrentDevice' in device && device.isCurrentDevice)) return;
    const allow = 'removedAt' in device;
    confirm.show({
      title: allow ? strings.allowTitle : cloud.revokeDeviceConfirmTitle,
      message: allow ? strings.allowMessage(name) : cloud.revokeDeviceConfirmMessage(name),
      confirmText: allow ? strings.allow : cloud.revokeDevice,
      destructive: !allow,
      onConfirm: async () => {
        if (busy.current) return;
        busy.current = true;
        setUpdating(true);
        try {
          if ((await cloudAuthService.getSession(false))?.user.id !== state.accountId)
            throw new Error('Account changed');
          if (allow) await cloudAuthService.allowDevice(device.deviceId);
          else await cloudAuthService.revokeDevice(device.deviceId);
          toast.success(allow ? strings.allowed : cloud.revokeDeviceSuccess);
        } catch {
          toast.error(strings.failed);
        } finally {
          await refreshAccountDevices();
          busy.current = false;
          setUpdating(false);
        }
      },
    });
  };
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
              disabled={updating}
              onPress={() => requestChange(device, disambiguatedDeviceLabel(device, state.devices))}
              trailing={<AppText color="error">{cloud.revokeDevice}</AppText>}
              title={disambiguatedDeviceLabel(device, state.devices)}
              subtitle={`${formatDevicePlatform(device.platform)} · ${strings.registered(formatDeviceRegistrationDate(device.updatedAt))}`}
            />
          ))}
      </ListGroup>
      {state.status === 'ready' && state.removed.length > 0 && (
        <ListGroup variant="plain" header={strings.removedDevices}>
          {state.removed.map(device => {
            const name = disambiguatedDeviceLabel(device, state.removed);
            return (
              <ListRow
                key={device.deviceId}
                title={name}
                subtitle={`${formatDevicePlatform(device.platform)} · ${strings.removed(formatDeviceRegistrationDate(device.removedAt))}`}
                disabled={updating}
                onPress={() => requestChange(device, name)}
                trailing={<AppText color="primary">{strings.allow}</AppText>}
              />
            );
          })}
        </ListGroup>
      )}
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
