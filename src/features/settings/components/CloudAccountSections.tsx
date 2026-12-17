import { AppButton, AppCard, AppInput, AppText, ErrorStateView } from '@/src/components/core';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Stack } from '@/src/design-system';
import type { CloudAccountViewModel } from '../hooks/useCloudAccountViewModel';
import { PublishDisclosureSheet, SignOutReviewSheet } from './SyncSafetySheets';

/** Account identity resolution stays beside the editable name. */
export function CloudAccountSections({ vm }: { vm: CloudAccountViewModel; showDevices?: boolean }) {
  return (
    <Stack gap="md">
      {vm.profileUnavailable && (
        <ErrorStateView variant="inline" message={strings.profileStatusFailed} onRetry={vm.retry} />
      )}
      {!vm.profileChoice && vm.profileError && (
        <AppText variant="bodySmall" color="error">
          {vm.profileError}
        </AppText>
      )}
      {vm.profileChoice && (
        <AppCard elevation="none" radius="lg" borderColor="borderSubtle">
          <Stack gap="sm">
            <AppText variant="bodySmall">
              {vm.remoteName
                ? strings.profileInlineDiffers(vm.remoteName)
                : 'Your account has no display name. Choose a name for this device.'}
            </AppText>
            {vm.profileError && (
              <AppText variant="bodySmall" color="error">
                {vm.profileError}
              </AppText>
            )}
            {vm.remoteName ? (
              <Stack gap="xs">
                <AppButton
                  size="sm"
                  variant="secondary"
                  disabled={vm.profileBusy}
                  onPress={() => void vm.chooseProfileName('account')}
                >
                  {strings.profileInlineUseAccount(vm.remoteName)}
                </AppButton>
                <AppButton
                  size="sm"
                  variant="secondary"
                  disabled={vm.profileBusy}
                  onPress={() => void vm.chooseProfileName('device')}
                >
                  {strings.profileInlineKeepLocal}
                </AppButton>
              </Stack>
            ) : (
              <>
                <AppInput
                  label={strings.profileNameLabel}
                  value={vm.profileName}
                  onChangeText={vm.setProfileName}
                  testID="cloud-profile-name"
                />
                <AppButton
                  disabled={vm.profileBusy}
                  onPress={() => void vm.chooseProfileName('entered')}
                >
                  {strings.profileSave}
                </AppButton>
              </>
            )}
          </Stack>
        </AppCard>
      )}
    </Stack>
  );
}

export function CloudAccountSheets({ vm }: { vm: CloudAccountViewModel }) {
  return (
    <>
      <PublishDisclosureSheet
        visible={vm.publishTarget !== null}
        workplaceName={vm.publishTarget?.name ?? ''}
        accountName={vm.publishTarget?.accountName ?? ''}
        busy={vm.busyRow?.action === 'publish'}
        onOpenPrivacyPolicy={vm.openPrivacyPolicy}
        onConfirm={() => void vm.confirmPublishWorkplace()}
        onClose={vm.closePublishSheet}
      />
      <SignOutReviewSheet
        visible={vm.signOutSheetOpen}
        summary={vm.signOutSummary}
        warning={vm.signOutWarning}
        isSyncingBefore={vm.isSyncingBeforeSignOut}
        isSigningOut={vm.isSigningOut}
        onSyncBefore={() => void vm.syncBeforeSignOut()}
        onExport={vm.openExportBackup}
        onConfirm={() => void vm.confirmSignOut()}
        onClose={vm.closeSignOutSheet}
      />
    </>
  );
}
