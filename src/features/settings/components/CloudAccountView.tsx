import {
  AppButton,
  AppCard,
  AppInputField,
  AppText,
  ListGroup,
  ListRow,
} from '@/src/components/core';
import { LoadingView } from '@/src/components/shared/LoadingView';
import { EmptyStateView } from '@/src/components/shared/EmptyStateView';
import { ErrorStateView } from '@/src/components/shared/ErrorStateView';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { Stack } from '@/src/design-system';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { SettingsLayout } from './SettingsLayout';
import {
  useCloudAccountViewModel,
  type CloudAccountViewModel,
} from '../hooks/useCloudAccountViewModel';

export function CloudAccountView({ vm }: { vm: CloudAccountViewModel }) {
  return (
    <SettingsLayout title={strings.title}>
      <Stack gap="md">
        <LoadingView loading={vm.loading} variant="inline" />
        {vm.error && <ErrorStateView variant="inline" message={vm.error} onRetry={vm.retry} />}
        {vm.notice && <NoticeBanner tone="info" message={vm.notice} />}
        {!vm.configured ? (
          <EmptyStateView title={strings.notConfigured} />
        ) : !vm.session ? (
          <AppCard>
            <Stack gap="md">
              <AppInputField
                accessibilityLabel={strings.email}
                placeholder={strings.email}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={vm.email}
                onChangeText={vm.setEmail}
              />
              <AppInputField
                accessibilityLabel={strings.password}
                placeholder={strings.password}
                secureTextEntry
                value={vm.password}
                onChangeText={vm.setPassword}
              />
              <AppButton disabled={vm.loading || !vm.email || !vm.password} onPress={vm.signIn}>
                {strings.signIn}
              </AppButton>
              <AppButton
                variant="secondary"
                disabled={vm.loading || !vm.email || !vm.password}
                onPress={vm.signUp}
              >
                {strings.signUp}
              </AppButton>
            </Stack>
          </AppCard>
        ) : (
          <>
            <AppCard>
              <Stack gap="sm">
                <AppText>{vm.session.user.email}</AppText>
                {vm.enrollment && (
                  <>
                    <AppText>
                      {strings.userId}: {vm.enrollment.userId}
                    </AppText>
                    <AppText>
                      {strings.deviceId}: {vm.enrollment.deviceId}
                    </AppText>
                  </>
                )}
                <AppButton variant="secondary" disabled={vm.loading} onPress={vm.signOut}>
                  {strings.signOut}
                </AppButton>
              </Stack>
            </AppCard>
            <ListGroup variant="plain" header={strings.workplaces}>
              {vm.workplaces.map(workplace => (
                <ListRow
                  key={workplace.workplaceId}
                  title={workplace.name}
                  subtitle={workplace.defaultCurrencyCode}
                  disabled
                />
              ))}
            </ListGroup>
            {!vm.loading && !vm.error && vm.workplaces.length === 0 && (
              <EmptyStateView title={strings.noWorkplaces} />
            )}
          </>
        )}
      </Stack>
    </SettingsLayout>
  );
}
export default function CloudAccountScreen() {
  return <CloudAccountView vm={useCloudAccountViewModel()} />;
}
