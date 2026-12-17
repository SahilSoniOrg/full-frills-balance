import { AppButton, AppCard, AppInput, AppText, Icon } from '@/src/components/core';
import { ModalActions } from '@/src/components/overlays/ModalActions';
import { ModalSurface } from '@/src/components/overlays/ModalSurface';
import { NoticeBanner } from '@/src/components/shared/NoticeBanner';
import { CLOUD_ACCOUNT_STRINGS as strings } from '@/src/constants/copy/domains/cloudAccountStrings';
import { Box, Stack } from '@/src/design-system';
import type { SignOutWorkSummary, WorkplaceRemovalImpact } from '@/src/services/sync';
import { useState } from 'react';

interface PublishDisclosureSheetProps {
  visible: boolean;
  workplaceName: string;
  accountName: string;
  busy: boolean;
  onOpenPrivacyPolicy: () => void;
  onConfirm: () => void;
  onClose: () => void;
}

export function PublishDisclosureSheet({
  visible,
  workplaceName,
  accountName,
  busy,
  onOpenPrivacyPolicy,
  onConfirm,
  onClose,
}: PublishDisclosureSheetProps) {
  return (
    <ModalSurface
      visible={visible}
      title={strings.disclosureTitle}
      onClose={busy ? () => {} : onClose}
      position="bottomSheet"
      fixedHeight={false}
      contentTestID="publish-disclosure-sheet"
      footer={
        <ModalActions
          actions={[
            {
              label: busy ? strings.publishing : strings.confirmPublish,
              onPress: onConfirm,
              loading: busy,
              disabled: busy,
              testID: 'publish-disclosure-confirm',
            },
            {
              label: strings.cancel,
              role: 'secondary',
              onPress: onClose,
              disabled: busy,
              testID: 'publish-disclosure-cancel',
            },
          ]}
        />
      }
    >
      <Stack gap="md">
        <AppText variant="subheading">{workplaceName}</AppText>
        <AppText variant="bodySmall">{strings.disclosureAccount(accountName)}</AppText>
        <AppText variant="bodySmall" color="secondary">
          {strings.disclosureBody}
        </AppText>
        <Box alignItems="flex-start">
          <AppButton variant="ghost" size="sm" onPress={onOpenPrivacyPolicy}>
            {strings.privacyPolicyLink}
          </AppButton>
        </Box>
      </Stack>
    </ModalSurface>
  );
}

interface SignOutReviewSheetProps {
  visible: boolean;
  summary: SignOutWorkSummary | null;
  warning: string | null;
  isSyncingBefore: boolean;
  isSigningOut: boolean;
  onSyncBefore: () => void;
  onExport: () => void;
  onConfirm: () => void;
  onClose: () => void;
}

export function SignOutReviewSheet({
  visible,
  summary,
  warning,
  isSyncingBefore,
  isSigningOut,
  onSyncBefore,
  onExport,
  onConfirm,
  onClose,
}: SignOutReviewSheetProps) {
  const [confirmText, setConfirmText] = useState('');
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (!visible) setConfirmText('');
  }

  const hasUnsyncedRisk = Boolean(
    summary &&
    (summary.pendingEditCount > 0 ||
      summary.pendingPublishCount > 0 ||
      summary.conflictCount > 0 ||
      summary.failedUploadCount > 0),
  );
  const needsTypedConfirm = hasUnsyncedRisk;
  const typedMatches =
    !needsTypedConfirm || confirmText.trim().toUpperCase() === strings.signOutTypeToConfirmToken;
  const busy = isSyncingBefore || isSigningOut;

  const metrics: { testID: string; label: string }[] = [];
  if (summary) {
    if (summary.syncedWorkplaceCount > 0) {
      metrics.push({
        testID: 'sign-out-synced-removed-count',
        label: strings.signOutSyncedRemovedCount(summary.syncedWorkplaceCount),
      });
    }
    if (summary.pendingEditCount > 0) {
      metrics.push({
        testID: 'sign-out-pending-edits-count',
        label: strings.signOutPendingEditsCount(summary.pendingEditCount),
      });
    }
    if (summary.pendingPublishCount > 0) {
      metrics.push({
        testID: 'sign-out-pending-publishes-count',
        label: strings.signOutPendingPublishesCount(summary.pendingPublishCount),
      });
    }
    if (summary.conflictCount > 0) {
      metrics.push({
        testID: 'sign-out-conflicts-count',
        label: strings.signOutConflictsCount(summary.conflictCount),
      });
    }
    if (summary.failedUploadCount > 0) {
      metrics.push({
        testID: 'sign-out-failed-uploads-count',
        label: strings.signOutFailedUploadsCount(summary.failedUploadCount),
      });
    }
  }

  return (
    <ModalSurface
      visible={visible}
      title={strings.signOutReviewTitle}
      onClose={busy ? () => {} : onClose}
      position="bottomSheet"
      fixedHeight={false}
      keyboardAvoiding={needsTypedConfirm}
      contentTestID="cloud-sign-out-review"
      footer={
        <ModalActions
          actions={[
            {
              label: strings.signOutConfirmReset,
              variant: 'destructive',
              onPress: onConfirm,
              loading: isSigningOut,
              disabled: busy || !summary || !typedMatches,
              testID: 'sign-out-confirm-button',
            },
            {
              label: strings.cancel,
              role: 'secondary',
              onPress: onClose,
              disabled: busy,
              testID: 'sign-out-cancel-button',
            },
          ]}
        />
      }
    >
      <Stack gap="md">
        <AppText variant="bodySmall" color="secondary">
          {strings.signOutReviewBody}
        </AppText>

        {summary && summary.localOnlyWorkplaceCount > 0 && (
          <NoticeBanner
            tone="info"
            icon={Icon.CheckCircle}
            message={strings.signOutLocalPreservedNote(summary.localOnlyWorkplaceCount)}
            testID="sign-out-local-preserved-notice"
          />
        )}

        {summary && (
          <Stack gap="xs">
            {summary.syncedWorkplaceNames.length > 0 && (
              <AppText variant="bodySmall">
                {strings.signOutRemovedNames(summary.syncedWorkplaceNames.join(', '))}
              </AppText>
            )}
            {summary.localOnlyWorkplaceNames.length > 0 && (
              <AppText variant="bodySmall">
                {strings.signOutRetainedNames(summary.localOnlyWorkplaceNames.join(', '))}
              </AppText>
            )}
            {summary.pausedWorkplaceCount > 0 && (
              <AppText variant="bodySmall">
                {strings.signOutPausedCount(summary.pausedWorkplaceCount)}:{' '}
                {summary.pausedWorkplaceNames.join(', ')}
              </AppText>
            )}
            {summary.syncErrors.map((error, index) => (
              <AppText key={`${index}-${error}`} variant="bodySmall">
                {strings.syncErrorPrefix(error)}
              </AppText>
            ))}
          </Stack>
        )}

        {hasUnsyncedRisk && (
          <NoticeBanner
            tone="warning"
            icon={Icon.Alert}
            message={strings.signOutUnsyncedWarning}
            testID="sign-out-unsynced-warning"
          />
        )}

        {metrics.length > 0 && (
          <AppCard elevation="none" radius="lg" borderColor="borderSubtle" padding="md">
            <Stack gap="xs">
              {metrics.map(item => (
                <AppText key={item.testID} variant="bodySmall" testID={item.testID}>
                  • {item.label}
                </AppText>
              ))}
            </Stack>
          </AppCard>
        )}

        {warning && <NoticeBanner tone="warning" message={warning} />}

        {needsTypedConfirm && (
          <AppInput
            label={strings.signOutTypeToConfirmLabel}
            placeholder={strings.signOutTypeToConfirmToken}
            autoCapitalize="characters"
            autoCorrect={false}
            value={confirmText}
            onChangeText={setConfirmText}
            editable={!busy}
            testID="sign-out-type-confirm-input"
          />
        )}

        {summary && summary.syncedWorkplaceCount > 0 && (
          <Stack gap="sm">
            <AppButton
              variant="secondary"
              disabled={busy}
              loading={isSyncingBefore}
              onPress={onSyncBefore}
              testID="sign-out-sync-before"
            >
              {isSyncingBefore ? strings.signOutSyncingLabel : strings.signOutSyncBefore}
            </AppButton>
            <AppButton
              variant="outline"
              disabled={busy}
              onPress={() => {
                onClose();
                onExport();
              }}
              testID="sign-out-export-backup"
            >
              {strings.signOutExportBackup}
            </AppButton>
          </Stack>
        )}
      </Stack>
    </ModalSurface>
  );
}

interface CloudDeletionSheetProps {
  visible: boolean;
  workplaceName: string;
  impact: WorkplaceRemovalImpact | null;
  isDeleting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function CloudDeletionSheet({
  visible,
  workplaceName,
  impact,
  isDeleting,
  onConfirm,
  onClose,
}: CloudDeletionSheetProps) {
  const [confirmText, setConfirmText] = useState('');
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (!visible) setConfirmText('');
  }

  const deadline = impact ? new Date(impact.estimatedDeletionExpiresAt).toLocaleDateString() : '';
  const nameMatches = confirmText.trim() === workplaceName.trim();

  return (
    <ModalSurface
      visible={visible}
      title={strings.cloudDeleteReviewTitle}
      onClose={isDeleting ? () => {} : onClose}
      position="bottomSheet"
      fixedHeight={false}
      keyboardAvoiding
      contentTestID="workplace-cloud-delete-review"
      footer={
        <ModalActions
          actions={[
            {
              label: strings.cloudDeleteConfirmButton,
              variant: 'destructive',
              onPress: onConfirm,
              loading: isDeleting,
              disabled: isDeleting || !nameMatches,
              testID: 'cloud-delete-confirm-button',
            },
            {
              label: strings.cancel,
              role: 'secondary',
              onPress: onClose,
              disabled: isDeleting,
              testID: 'cloud-delete-cancel-button',
            },
          ]}
        />
      }
    >
      <Stack gap="md">
        <AppText variant="bodySmall" color="secondary">
          {strings.cloudDeleteReviewBody(workplaceName, deadline)}
        </AppText>

        {impact && (
          <AppCard elevation="none" radius="lg" borderColor="borderSubtle" padding="md">
            <Stack gap="xs">
              <AppText variant="bodySmall" testID="cloud-delete-deadline">
                • {strings.cloudDeleteDeadlineLabel(deadline)}
              </AppText>
              {impact.pendingEditCount > 0 && (
                <AppText variant="bodySmall" testID="cloud-delete-pending-edits">
                  • {strings.cloudDeletePendingEditsCount(impact.pendingEditCount)}
                </AppText>
              )}
              {impact.conflictCount > 0 && (
                <AppText variant="bodySmall" testID="cloud-delete-conflicts">
                  • {strings.cloudDeleteConflictsCount(impact.conflictCount)}
                </AppText>
              )}
            </Stack>
          </AppCard>
        )}

        <AppInput
          label={strings.cloudDeleteTypeToConfirmLabel(workplaceName)}
          placeholder={workplaceName}
          autoCapitalize="none"
          autoCorrect={false}
          value={confirmText}
          onChangeText={setConfirmText}
          editable={!isDeleting}
          testID="cloud-delete-type-confirm-input"
        />
      </Stack>
    </ModalSurface>
  );
}
