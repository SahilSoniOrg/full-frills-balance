export const CLOUD_ACCOUNT_STRINGS = {
  title: 'Cloud Account',
  email: 'Email',
  password: 'Password',
  signIn: 'Sign In',
  signUp: 'Sign Up',
  signOut: 'Sign Out',
  workplaces: 'Cloud Workplaces',
  noWorkplaces: 'No cloud workplaces',
  localWorkplaces: 'Local Workplaces',
  noLocalWorkplaces: 'No local-only workplaces',
  publish: 'Publish',
  download: 'Download',
  syncNow: 'Sync now',
  retrySync: 'Retry sync',
  syncSuccess: 'Workplace synced.',
  searchDescription: 'Sign in, publish a workplace, and download cloud copies.',
  syncConflictsNotice: (count: number) =>
    count === 1
      ? 'Sync finished with 1 conflict to review.'
      : `Sync finished with ${count} conflicts to review.`,
  syncValidationNotice: (count: number) =>
    count === 1
      ? 'Sync finished, but 1 change failed validation.'
      : `Sync finished, but ${count} changes failed validation.`,
  syncConflictsAndValidationNotice: (conflictCount: number, failureCount: number) =>
    `Sync finished with ${conflictCount} ${conflictCount === 1 ? 'conflict' : 'conflicts'} to review and ${failureCount} ${failureCount === 1 ? 'change' : 'changes'} that failed validation.`,
  syncPausedNotice: 'Sync turned off on this device. Offline edits stay queued.',
  syncResumedNotice: 'Automatic sync resumed on this device.',
  syncModeTitle: 'Sync on this device',
  syncModeAutomatic: 'Automatic',
  syncModeOff: 'Off',
  syncModeAutomaticDesc: 'Uploads and downloads changes automatically on this device.',
  syncModeOffDesc: 'Stops uploads and downloads on this device. Offline edits stay queued.',
  syncStatusTitle: 'Sync status',
  lastSyncedLabel: (formatted: string) => `Last synced ${formatted}`,
  neverSyncedLabel: 'Not synced yet',
  syncOffStatusLabel: 'Sync is off on this device',
  syncErrorPrefix: (message: string) => `Sync error: ${message}`,
  authRequiredToSync: 'Sign in required to sync',
  deletionPendingStatusLabel: 'Cloud deletion pending · Sync paused',
  deletionPendingBanner: (formattedDeadline: string) =>
    `Cloud deletion is pending. Sync is paused and your local copy and queued edits are preserved on this device. Permanent cloud deletion is scheduled for ${formattedDeadline}.`,
  deletionPendingBannerNoDate:
    'Cloud deletion is pending. Sync is paused and your local copy and queued edits are preserved on this device until permanent deletion.',
  cloudExpiredStatusLabel: 'Cloud copy expired · Local-only',
  cloudIncarnationMismatchStatusLabel: 'Cloud copy changed · Sync paused',
  cloudIncarnationMismatchBanner:
    'This device cannot safely match the cloud data generation. Sync is paused. Your local Workplace and queued edits stay on this device. Export a backup, keep this copy as local-only, or remove it from this device and download the current cloud Workplace.',
  keepLocalOnlyAfterGenerationPause: 'Keep as local-only',
  keepLocalOnlyAfterGenerationPauseSuccess:
    'Cloud sync link cleared. This Workplace stays on this device as local-only with your edits preserved.',
  exportBackupForGenerationPause: 'Export backup',
  cloudExpiredBanner:
    'The cloud copy expired after the 30-day retention period and was permanently deleted. Your local Workplace is preserved on this device as local-only and will not auto-publish, merge, or erase.',
  pendingDeletionsHeader: 'Pending cloud deletions',
  pendingDeletionDeadlineLabel: (formattedDeadline: string) =>
    `Deletes permanently on ${formattedDeadline}`,
  pendingDeletionExpiredLabel: 'Deletion window expired · Permanent deletion pending',
  restoreCloudWorkplace: 'Restore cloud Workplace',
  restoreCloudSuccess:
    'Cloud Workplace restored. It is back in normal selection and sync will catch up.',
  refreshDeletionStatus: 'Refresh status',
  removeFromDeviceTitle: 'Remove from this Device',
  removeFromDeviceDesc:
    'Deletes only the local copy and local sync state on this device. Your cloud Workplace and other devices stay untouched.',
  removeFromDeviceConfirmTitle: 'Remove from this Device?',
  removeFromDeviceConfirmMessage: (name: string, isLast: boolean) =>
    isLast
      ? `Removing "${name}" deletes its local copy and local sync state from this device, and opens Setup because it is your only local space. Your cloud Workplace and other devices remain intact.`
      : `Removing "${name}" deletes its local copy and local sync state from this device. Your cloud Workplace and other devices remain intact.`,
  removeFromDeviceConfirmButton: 'Remove from this Device',
  removeFromDeviceWarning:
    'Removed from this device, but some local cleanup steps had problems. Cloud copy remains available.',
  removeFromDeviceError: (space: string) =>
    `Could not confirm whether the ${space} was removed from this device.`,
  resetCleanupWarning:
    'Your data was reset, but some local cleanup could not finish. Restart the app to retry it.',
  removeFromDeviceSuccess: 'Workplace removed from this device. Cloud copy remains available.',
  deleteFromCloudAndDeviceTitle: 'Delete from cloud and this Device',
  deleteFromCloudAndDeviceDesc:
    'Locks cloud sync immediately, removes this device’s local copy, and schedules permanent cloud deletion after 30 days.',
  cloudDeleteReviewTitle: 'Delete from cloud and this Device?',
  cloudDeleteReviewBody: (name: string, formattedDeadline: string) =>
    `Requesting cloud deletion for "${name}" immediately locks uploads and downloads and hides it from new-device selection. Your local copy on this device will be removed and its pending edits will not upload after the request. Other devices keep their local copies with sync paused. You can restore it before ${formattedDeadline}, after which the cloud Workplace and all its cloud data are permanently deleted.`,
  cloudDeleteDeadlineLabel: (formattedDeadline: string) =>
    `Permanent cloud deletion deadline: ${formattedDeadline}`,
  cloudDeletePendingEditsCount: (count: number) => `Pending edits on this device: ${count}`,
  cloudDeleteConflictsCount: (count: number) => `Open conflicts on this device: ${count}`,
  cloudDeleteConfirmButton: 'Delete from cloud and this Device',
  cloudDeleteSuccess: (formattedDeadline: string) =>
    `Cloud deletion requested and local copy removed. You can restore it from Cloud Account before ${formattedDeadline}.`,
  deletionPendingError: 'This cloud Workplace is pending deletion and sync is locked.',
  deletionExpiredError: 'The 30-day restore window has expired for this cloud Workplace.',
  onThisDevice: 'On this device',
  synced: 'Synced',
  disclosureTitle: 'Before your first cloud upload',
  disclosureBody:
    'Phase 1 cloud sync uploads this Workplace without client-side encryption — synced records are not encrypted client-side and are readable by the service. Synced data includes accounts, journals, budgets, planned payments, eligible Workplace settings, audit history, and contact email addresses on Person records. Gmail messages, email inbox records, raw email content, raw SMS, Device preferences, and derived balances stay on this device.',
  privacyPolicyLink: 'Read privacy policy',
  uploadGatedNotice: 'Cloud upload is currently disabled in this build while rollout is staged.',
  confirmPublish: 'Confirm & Publish',
  cancel: 'Cancel',
  publishSuccess: 'Workplace published to cloud sync.',
  downloadSuccess: 'Cloud Workplace downloaded to this device.',
  signOutReviewTitle: 'Sign out and reset this device?',
  signOutReviewBody:
    'Signing out runs a full local Factory Reset on this device. It clears downloaded cloud Workplaces, local books, pending edits, interrupted publishes, conflicts, sync state, and cached cloud identity. Accepted cloud Workplaces stay safe in the cloud for when you sign in again.',
  signOutLocalOnlyWarning:
    'Local-only Workplaces will be permanently lost on this device unless you export a backup first.',
  signOutLocalOnlyCount: (count: number) => `Local-only Workplaces: ${count}`,
  signOutPendingEditsCount: (count: number) => `Pending edits: ${count}`,
  signOutPendingPublishesCount: (count: number) => `Interrupted publishes: ${count}`,
  signOutConflictsCount: (count: number) => `Conflicts: ${count}`,
  signOutFailedUploadsCount: (count: number) => `Failed uploads: ${count}`,
  signOutExportBackup: 'Export backup',
  signOutSyncBefore: 'Sync before signing out',
  signOutSyncCleanNotice: 'All syncable cloud changes are up to date.',
  signOutSyncIncompleteWarning:
    'Sync finished with remaining pending edits, interrupted publishes, conflicts, or upload errors. Review the updated counts before resetting.',
  signOutConfirmReset: 'Sign out & reset device',
  notConfigured: 'Cloud account is not configured for this build.',
  confirmationRequired: 'Check your email to confirm your account before signing in.',
  authRequiredError: 'Sign in to access your cloud account.',
  deviceNotEnrolledError: 'This device is not enrolled. Try signing in again.',
  accessDeniedError: 'You do not have permission to access these cloud workplaces.',
  uploadGatedError: 'Cloud upload is currently disabled in this build.',
  disclosureRequiredError: 'Review and accept the plaintext cloud upload disclosure first.',
  alreadyPublishedError: 'This Workplace is already published to cloud sync.',
  alreadyLocalError: 'This cloud Workplace is already on this device.',
  error: 'Unable to access cloud account',
};
