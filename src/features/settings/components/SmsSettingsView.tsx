import { AppText, Badge, ListGroup, ListRow } from '@/src/components/core';
import { Icon } from '@/src/types/domainIcons';
import { AppConfig } from '@/src/constants';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import { transactionCaptureStrings } from '@/src/constants/copy/domains/transactionCaptureStrings';
import { Stack } from '@/src/design-system';
import { useHourCyclePrefs } from '@/src/hooks/useHourCyclePrefs';
import { useShortcutSmsStatus } from '@/src/hooks/useShortcutSmsStatus';
import { shortcutSmsIntakeService } from '@/src/services/sms/ShortcutSmsIntakeService';
import { alert } from '@/src/services/feedback/alerts';
import { formatDate } from '@/src/utils/dateFormatting';
import { useState } from 'react';
import { Linking, Platform } from 'react-native';

interface SmsSettingsViewProps {
  isAutomaticSmsImportEnabled: boolean;
  areSmsReviewNotificationsEnabled: boolean;
  showSmsNotificationDetails: boolean;
  notificationsBlocked: boolean;
  onToggleSmsNotificationDetails: (enabled: boolean) => void;
  onToggleSmsImport: (enabled: boolean) => void;
  onToggleSmsReviewNotifications: (enabled: boolean) => void;
  onOpenInbox: () => void;
}

export function SmsSettingsView({
  isAutomaticSmsImportEnabled,
  areSmsReviewNotificationsEnabled,
  showSmsNotificationDetails,
  notificationsBlocked,
  onToggleSmsNotificationDetails,
  onToggleSmsImport,
  onToggleSmsReviewNotifications,
  onOpenInbox,
}: SmsSettingsViewProps) {
  const { personalization: strings, smsAlerts, hub } = AppConfig.strings.settings;
  const isIOS = Platform.OS === 'ios';
  const shortcutReviewDescription = shortcutSmsIntakeService.supportsBackgroundImport
    ? strings.shortcutSmsBackgroundReviewNotificationsDesc
    : strings.shortcutSmsReviewNotificationsDesc;

  return (
    <SettingsLayout title={strings.smsSettingsTitle}>
      {Platform.OS === 'android' ? (
        <ListGroup
          variant="plain"
          header={strings.smsAutomationHeader}
          headerAccessory={
            <Badge
              variant={isAutomaticSmsImportEnabled ? 'success' : 'default'}
              size="sm"
              icon={isAutomaticSmsImportEnabled ? Icon.Check : undefined}
            >
              {isAutomaticSmsImportEnabled ? strings.smsImportOn : strings.smsImportOff}
            </Badge>
          }
          footer={strings.smsAutomationFooter}
        >
          <ListRow
            focusId="sms-automation-import"
            icon={Icon.Zap}
            title={strings.smsImportTitle}
            subtitle={strings.smsImportDesc}
            testID="automation-sms-import-toggle"
            trailing={
              <ListRow.Toggle
                value={isAutomaticSmsImportEnabled}
                onValueChange={onToggleSmsImport}
              />
            }
          />
        </ListGroup>
      ) : shortcutSmsIntakeService.canSetUp ? (
        <ShortcutSmsSetup />
      ) : null}

      <ListGroup
        variant="plain"
        header={strings.smsReviewAlertsHeader}
        headerAccessory={
          notificationsBlocked ? (
            <Badge variant="warning" size="sm" icon={Icon.Alert}>
              {smsAlerts.blocked}
            </Badge>
          ) : null
        }
      >
        <ListRow
          focusId="sms-review-notifications"
          icon={Icon.Notifications}
          title={strings.smsReviewNotificationsTitle}
          subtitle={isIOS ? shortcutReviewDescription : strings.smsReviewNotificationsDesc}
          testID="automation-sms-review-notifications-toggle"
          trailing={
            <ListRow.Toggle
              value={areSmsReviewNotificationsEnabled}
              onValueChange={onToggleSmsReviewNotifications}
            />
          }
        />
        <ListRow
          icon={Icon.Notifications}
          focusId="sms-notification-details"
          title={hub.smsNotificationDetailsTitle}
          subtitle={strings.smsNotificationDetailsDesc}
          disabled={!areSmsReviewNotificationsEnabled}
          testID="sms-notification-details-toggle"
          trailing={
            <ListRow.Toggle
              value={showSmsNotificationDetails}
              onValueChange={onToggleSmsNotificationDetails}
            />
          }
        />
        {notificationsBlocked ? (
          <ListRow
            icon={Icon.Settings}
            title={smsAlerts.allowNotifications}
            onPress={() => onToggleSmsReviewNotifications(true)}
          />
        ) : null}
      </ListGroup>

      <ListGroup variant="plain" header={strings.smsManagementHeader}>
        <ListRow
          focusId="sms-inbox"
          icon={Icon.MessageSquare}
          title={strings.transactionInboxTitle}
          subtitle={strings.transactionInboxDesc}
          onPress={onOpenInbox}
          testID="settings-sms-inbox"
        />
      </ListGroup>
    </SettingsLayout>
  );
}

function ShortcutSmsSetup() {
  const [updating, setUpdating] = useState(false);
  const { status, setStatus } = useShortcutSmsStatus(!updating);
  const { resolvedHourCycle } = useHourCyclePrefs();
  const copy = transactionCaptureStrings.shortcutSms;

  const openSetupVideo = () => {
    void Linking.openURL(AppConfig.links.shortcutSmsSetupVideoUrl).catch(() => {
      alert.show({ message: copy.setupVideoError, type: 'error' });
    });
  };

  const setCaptureEnabled = async (enabled: boolean) => {
    setUpdating(true);
    try {
      await shortcutSmsIntakeService.setCaptureEnabled(enabled);
      setStatus(current =>
        typeof current === 'object' ? { ...current, captureEnabled: enabled } : current,
      );
    } catch {
      alert.show({
        title: copy.captureUpdateError,
        message: AppConfig.strings.settings.smsAlerts.updateImportErrorMessage,
        type: 'error',
      });
    } finally {
      setUpdating(false);
    }
  };

  const captureEnabled = typeof status === 'object' ? status.captureEnabled : undefined;
  let footer: string;
  if (status === 'unavailable') footer = copy.unavailable;
  else if (status === 'loading') footer = copy.loading;
  else if (captureEnabled === false) footer = copy.capturePaused;
  else if (status.firstReceivedAt === null) footer = copy.waiting;
  else {
    footer = copy.firstReceived(
      formatDate(status.firstReceivedAt, { includeTime: true, hourCycle: resolvedHourCycle }),
    );
  }

  return (
    <ListGroup variant="plain" header={copy.title} footer={footer}>
      {shortcutSmsIntakeService.canToggleCapture ? (
        <ListRow
          focusId="shortcut-sms-import"
          icon={Icon.Zap}
          title={copy.captureToggleTitle}
          subtitle={copy.captureToggleDescription}
          testID="shortcut-sms-import-toggle"
          disabled={updating || captureEnabled === undefined}
          trailing={
            <ListRow.Toggle value={captureEnabled === true} onValueChange={setCaptureEnabled} />
          }
        />
      ) : null}
      <ListRow
        icon={Icon.PlaySquare}
        title={copy.setupVideoTitle}
        subtitle={copy.setupVideoSubtitle}
        accessibilityRole="link"
        onPress={openSetupVideo}
      />
      <Stack gap="sm" padding="md">
        {copy.steps.map((step, index) => (
          <AppText key={step} variant="bodySmall" color="secondary">
            {`${index + 1}. ${step}`}
          </AppText>
        ))}
        <AppText variant="bodySmall" color="secondary">
          {copy.privacy}
        </AppText>
        <AppText variant="bodySmall" color="secondary">
          {copy.replayHint}
        </AppText>
      </Stack>
    </ListGroup>
  );
}
