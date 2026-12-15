import { AppConfig } from '@/src/constants';
import { Stack } from '@/src/design-system';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import { ListGroup } from '@/src/components/core';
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
import { cloudAuthService, isSupabaseConfigured } from '@/src/services/sync';
import { CLOUD_ACCOUNT_STRINGS as cloudStrings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { useProfilePrefs } from '@/src/hooks/useProfilePrefs';
import { useGlobalSyncStatus, syncHealthLabel } from '@/src/hooks/useSyncStatus';
import type { Session } from '@supabase/supabase-js';
import { useIsFocused } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';

export function SettingsView({ actions }: { actions: SettingsActions }) {
  const { copyTone } = useCopyTone();
  const { userName } = useProfilePrefs();
  const sync = useGlobalSyncStatus();
  const [session, setSession] = useState<Session | null>(null);
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused || !isSupabaseConfigured()) return;
    let active = true;
    void (async () => {
      try {
        const current = await cloudAuthService.getSession();
        if (!active) return;
        setSession(current);
        setDeviceCount(null);
        if (!current) return;
        const devices = await cloudAuthService.listEnrolledDevices();
        const latest = await cloudAuthService.getSession();
        if (active && latest?.user.id === current.user.id) setDeviceCount(devices.length);
      } catch {
        if (active) setDeviceCount(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [isFocused]);
  const firstSync = Array.from(sync.byWorkplace.values()).find(item => item.isSynced);
  const syncSummary =
    sync.hasAnyError || sync.totalIssueCount > 0 || sync.hasAuthRequired
      ? cloudStrings.syncErrorStatus
      : firstSync
        ? syncHealthLabel(firstSync.health)
        : session
          ? cloudStrings.profileConnected
          : cloudStrings.profileLocal;

  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<TextInput>(null);
  // Re-render when this screen is focused again (e.g. after connecting Gmail).
  const workplaceId = useOptionalWorkplace()?.workplaceId;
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
    }),
    [gmailConnected, gmailFeatureEnabled],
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
                  title,
                  subtitle:
                    id === 'profile' && isSupabaseConfigured()
                      ? session
                        ? `${session.user.email ?? userName} · ${syncSummary}`
                        : `${userName} · ${cloudStrings.profileLocal}`
                      : id === 'devices'
                        ? session && deviceCount !== null
                          ? cloudStrings.settingsDevicesCount(deviceCount)
                          : cloudStrings.settingsThisDeviceOnly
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
