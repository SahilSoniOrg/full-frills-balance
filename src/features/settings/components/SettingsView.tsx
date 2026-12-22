import { AppConfig } from '@/src/constants';
import { Stack } from '@/src/design-system';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import { ErrorStateView, ListGroup } from '@/src/components/core';
import { Platform, TextInput } from 'react-native';
import { SettingsSearchResults } from '@/src/features/settings/components/SettingsSearchResults';
import {
  createSettingsSearchCatalog,
  getSettingsHubSections,
  type SettingsActions,
  type SettingsSearchCapabilities,
} from '@/src/features/settings/components/settingsSections';
import { useCopyTone } from '@/src/hooks/useCopyTone';
import {
  isGmailCaptureAccountHelpVisible,
  isGmailCaptureConnectedControlsVisible,
  isGmailCaptureSectionVisible,
} from '@/src/features/settings/utils/gmailCaptureVisibility';
import { useOptionalWorkplace } from '@/src/contexts/WorkplaceContext';
import { usePostHogFeatureFlag } from '@/src/hooks/usePostHogFeatureFlag';
import { POSTHOG_FEATURE_FLAGS } from '@/src/services/analytics/featureFlags';
import { gmailBinding } from '@/src/services/email/gmailConnection';
import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { isSupabaseConfigured } from '@/src/services/sync';
import { useAccountDevices } from '../hooks/useAccountDevices';
import { CLOUD_ACCOUNT_STRINGS as cloudStrings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import {
  retrySyncStatusObservation,
  useGlobalSyncStatus,
  useWorkplaceSyncStatus,
} from '@/src/hooks/useSyncStatus';
import { globalSyncLabel } from '@/src/hooks/syncStatusPresentation';
import { syncProjectionCopy } from '@/src/constants/copy/domains/syncProjection';
import { useMemo, useRef, useState } from 'react';

export function SettingsView({ actions }: { actions: SettingsActions }) {
  const { copyTone } = useCopyTone();
  const { userName } = useProfilePrefs();
  const sync = useGlobalSyncStatus();
  const devices = useAccountDevices();
  const syncSummary = globalSyncLabel(sync);
  const statusCopy = syncProjectionCopy();

  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<TextInput>(null);
  // Re-render when this screen is focused again (e.g. after connecting Gmail).
  const workplace = useOptionalWorkplace();
  const workplaceId = workplace?.workplaceId;
  const workplaceSync = useWorkplaceSyncStatus(workplaceId);
  const gmailFeatureEnabled = usePostHogFeatureFlag(POSTHOG_FEATURE_FLAGS.gmailCaptureSettings);
  const gmailConnected = !!workplaceId && !!gmailBinding(workplaceId);

  const searchCapabilities = useMemo<SettingsSearchCapabilities>(
    () => ({
      smsReviewAlerts: Platform.OS === 'android' || shortcutSmsIntakeService.canSetUp,
      shortcutSmsControl: shortcutSmsIntakeService.canToggleCapture,
      gmailCapture: isGmailCaptureSectionVisible(gmailFeatureEnabled, gmailConnected),
      gmailCaptureConnected: isGmailCaptureConnectedControlsVisible(
        gmailFeatureEnabled,
        gmailConnected,
      ),
      gmailCaptureAccountHelp: isGmailCaptureAccountHelpVisible(
        gmailFeatureEnabled,
        gmailConnected,
      ),
      cloudSync: isSupabaseConfigured(),
      workplaceSync:
        workplaceSync === null ? 'unknown' : workplaceSync.isSynced ? 'synced' : 'local',
    }),
    [gmailConnected, gmailFeatureEnabled, workplaceSync],
  );
  const searchItems = useMemo(
    () => createSettingsSearchCatalog(actions, searchCapabilities, copyTone),
    [actions, searchCapabilities, copyTone],
  );
  const hubSections = useMemo(
    () => getSettingsHubSections(copyTone, searchCapabilities),
    [copyTone, searchCapabilities],
  );

  return (
    <SettingsLayout
      title={AppConfig.strings.settings.title}
      scrollViewProps={{ onScrollBeginDrag: () => searchInputRef.current?.blur() }}
    >
      <Stack gap="md">
        <SettingsSearchResults
          query={searchQuery}
          onQueryChange={setSearchQuery}
          items={searchItems}
          inputRef={searchInputRef}
        />
        {!searchQuery.trim() && sync.observation === 'error' && (
          <ErrorStateView
            variant="inline"
            message={statusCopy.unavailable}
            onRetry={retrySyncStatusObservation}
          />
        )}
        {!searchQuery.trim() &&
          hubSections.map(section => (
            <ListGroup
              variant="plain"
              key={section.header}
              header={section.header}
              items={section.rows}
              toRow={({ id, icon, title, description, action, testID }) => {
                return {
                  id,
                  focusId: id,
                  icon,
                  title:
                    id === 'workplace' && workplace?.activeWorkplace.name
                      ? `Settings for ${workplace.activeWorkplace.name}`
                      : title,
                  subtitle:
                    id === 'profile' && isSupabaseConfigured()
                      ? devices.status === 'ready'
                        ? `${userName} · ${syncSummary}`
                        : devices.status === 'signed_out'
                          ? `${userName} · ${cloudStrings.profileLocal}`
                          : `${userName} · ${devices.status === 'loading' || devices.status === 'unknown' ? statusCopy.checking : statusCopy.unavailable}`
                      : id === 'devices'
                        ? devices.status === 'ready'
                          ? cloudStrings.settingsDevicesCount(devices.count)
                          : devices.status === 'signed_out' || devices.status === 'unavailable'
                            ? cloudStrings.settingsThisDeviceOnly
                            : devices.status === 'loading' || devices.status === 'unknown'
                              ? statusCopy.checking
                              : statusCopy.devicesUnavailable
                        : description,
                  onPress: () => actions[action](),
                  testID,
                };
              }}
            />
          ))}
      </Stack>
    </SettingsLayout>
  );
}

const SETTINGS_SCREEN_ACTIONS: SettingsActions = {
  onProfile: AppNavigation.toPersonalizationSettings,
  onAppearance: AppNavigation.toAppearanceSettings,
  onCaptureWorkspace: AppNavigation.toCaptureWorkspace,
  onSpendingReminders: AppNavigation.toSpendingReminderSettings,
  onSmsSettings: AppNavigation.toSmsSettings,
  onSmsInbox: AppNavigation.toTransactionInbox,
  onPrivacy: AppNavigation.toPrivacySecuritySettings,
  onPrivacyNotice: AppNavigation.toPrivacyNotice,
  onCurrentWorkplace: AppNavigation.toWorkplaceManagement,
  onManageSpaces: () => AppNavigation.toManageSpaces(),
  onDataManagement: AppNavigation.toDataManagementSettings,
  onMaintenance: AppNavigation.toMaintenanceSettings,
  onAbout: AppNavigation.toAboutSupportSettings,
  onDeviceSettings: AppNavigation.toDeviceSettings,
  onCloudAccount: () => AppNavigation.toCloudAccount(),
  onSyncConflicts: AppNavigation.toSyncConflicts,
};

export default function SettingsScreen() {
  return <SettingsView actions={SETTINGS_SCREEN_ACTIONS} />;
}
