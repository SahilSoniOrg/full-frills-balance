import { EmptyStateView, ErrorStateView, Icon, LoadingView } from '@/src/components/core';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';
import { CloudAuthCard } from '@/src/components/settings/CloudAuthCard';
import { CloudAccountSections, CloudAccountSheets } from './CloudAccountSections';
import { SettingsLayout } from './SettingsLayout';

export function CloudAccountView({ vm }: { vm: CloudAccountViewModel }) {
  return (
    <>
      <SettingsLayout title={strings.title}>
        <Stack gap="md">
          <LoadingView loading={vm.isLoading} variant="inline" />
          {vm.error && <ErrorStateView variant="inline" message={vm.error} onRetry={vm.retry} />}
          {!vm.configured ? (
            <EmptyStateView icon={Icon.Info} title={strings.notConfigured} />
          ) : !vm.isLoading && !vm.session ? (
            <CloudAuthCard {...vm} />
          ) : vm.session ? (
            <CloudAccountSections vm={vm} />
          ) : null}
        </Stack>
      </SettingsLayout>
      <CloudAccountSheets vm={vm} />
    </>
  );
}

export default function CloudAccountScreen() {
  return <CloudAccountView vm={useCloudAccountViewModel()} />;
}
