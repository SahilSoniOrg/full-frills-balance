import { AppSegmentedControl, ListGroup, ListRow } from '@/src/components/core';
import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Icon } from '@/src/types/domainIcons';
import { Stack } from '@/src/design-system';
import { DataExportSection } from '@/src/features/settings/components/DataExportSection';
import { SettingsLayout } from '@/src/features/settings/components/SettingsLayout';
import { useAppStrings } from '@/src/hooks/useCopyTone';
import { useSharePrefs } from '@/src/hooks/useSharePrefs';
import { ShareFormat } from '@/src/types/sharing';
import { AppNavigation } from '@/src/navigation/AppNavigation';
import { useLocalSearchParams } from 'expo-router';

function DataManagementSettingsView() {
  const strings = useAppStrings();
  const { intent } = useLocalSearchParams<{ intent?: string }>();
  const { defaultShareFormat, setDefaultShareFormat } = useSharePrefs();
  const shareFormatOptions = [
    { id: ShareFormat.TEXT, label: strings.settings.data.shareFormats.TEXT },
    { id: ShareFormat.CSV, label: strings.settings.data.shareFormats.CSV },
    { id: ShareFormat.MARKDOWN, label: strings.settings.data.shareFormats.MARKDOWN },
  ] as const;

  return (
    <SettingsLayout title={strings.settings.sections.dataManagement}>
      {intent === 'sign-out-backup' && (
        <ListGroup variant="plain">
          <ListRow
            title={CLOUD_ACCOUNT_STRINGS.signOutReturnToReview}
            icon={Icon.Refresh}
            onPress={() => AppNavigation.toCloudAccount({ signOutReview: '1' })}
          />
        </ListGroup>
      )}
      <DataExportSection
        signOutBackup={intent === 'sign-out-backup'}
        onImport={() => AppNavigation.toSetupJourney('settings_restore')}
      />

      <Stack gap="xxl">
        <ListGroup variant="plain" header="Sharing">
          <ListRow
            icon={Icon.Share}
            focusId="share-format"
            title={strings.settings.data.shareFormatTitle}
            subtitle={strings.settings.data.shareFormatDesc}
          >
            <AppSegmentedControl
              options={shareFormatOptions}
              value={defaultShareFormat}
              onChange={setDefaultShareFormat}
              flex
              size="md"
              testID="share-format-control"
            />
          </ListRow>
        </ListGroup>

        <ListGroup variant="plain" header={strings.settings.data.reviewHeader}>
          <ListRow
            focusId="audit-log"
            icon={Icon.History}
            title={strings.settings.data.auditBtn}
            subtitle={strings.settings.data.auditDesc}
            onPress={AppNavigation.toAuditLog}
          />
        </ListGroup>
      </Stack>
    </SettingsLayout>
  );
}

export default DataManagementSettingsView;
