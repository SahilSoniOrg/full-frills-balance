export const CLOUD_ACCOUNT_STRINGS = {
  title: 'Cloud Account',
  authHeroTitle: 'Keep your data available across devices',
  authBulletOffline: 'Keep working offline.',
  authBulletSelective: 'Choose which Workplaces to sync.',
  authBulletSafeSignOut: 'Local-only Workplaces stay on this device when you sign out.',
  continueWithEmail: 'Continue with Email',
  hideEmailForm: 'Hide email form',
  orDivider: 'or',
  postSignInBackupPrompt: 'Would you like to restore a cloud backup?',
  postSignInBackupTitle: 'Restore your data',
  postSignInChooseSpaceTitle: 'Choose a Workplace',
  postSignInChooseSpaceSubtitle: 'Select a Workplace to download to this device.',
  postSignInSyncingSpace: (name: string) => `Syncing ${name}…`,
  postSignInNoSpacesTitle: 'No cloud Workplaces found',
  postSignInNoSpacesSubtitle: 'Create a new Workplace to get started.',
  postSignInAllSpacesLocal: 'All your cloud Workplaces are already on this device.',
  postSignInCreateFreshSpace: 'Create a new Workplace',
  profileCloudConnected: (email: string) => `Connected as ${email}`,
  profileCloudLocal: 'Local profile',
  settingsDevicesCount: (count: number) =>
    count === 1 ? '1 connected device' : `${count} connected devices`,
  settingsThisDeviceOnly: 'This device only',
  drawerLocalAccountHint: 'Your data is on this device',
  drawerAvailableInCloud: 'Available in the cloud',
  devicesOtherSectionTitle: 'Other devices',
  devicesEmptyOther: 'No other connected devices.',
  devicesSignInHint: 'Sign in on another device to connect it.',
  devicesRemovalNote: 'Devices connected to your cloud account appear here.',
  hubBackupTitle: 'Protect your data with cloud sync',
  hubBackupDescription: 'Sign in to access your data on another device.',
  hubBackupSuggestion: 'Choose which Workplaces to sync after signing in.',
  hubBackupAction: 'Set up cloud sync',
  setupAccountOrBackupTitle: 'Sign in or restore a backup',
  setupLocalBackupHeading: 'Restore a local backup',
  postAuthChooseSpace: 'Select a space below to sync or download to this device.',
  postAuthSyncSpace: (name: string) => `Want to sync ‘${name}’ to the cloud?`,
  postAuthTurnOnSync: 'Turn on sync',
  postAuthNotNow: 'Not now',
  profileInlineDiffers: (name: string) => `Your account name is ${name}.`,
  profileInlineUseAccount: (name: string) => `Use ${name}`,
  profileInlineKeepLocal: 'Keep local name',
  email: 'Email',
  password: 'Password',
  emailPlaceholder: 'you@example.com',
  passwordPlaceholder: 'At least 6 characters',
  signIn: 'Sign In',
  signUp: 'Sign Up',
  continueWithGoogle: 'Continue with Google',
  continueWithApple: 'Continue with Apple',
  signOut: 'Sign Out',
  forgotPassword: 'Forgot password?',
  resetPasswordTitle: 'Reset password',
  resetPasswordNewPassword: 'New password',
  resetPasswordSave: 'Save password',
  resetPasswordSuccess: 'Your password has been updated.',
  resetPasswordContinue: 'Continue',
  resetPasswordInvalidLink: 'This reset link is invalid or has expired. Request a new link.',
  forgotPasswordSent: (email: string) => `Password reset link sent to ${email}.`,
  forgotPasswordNeedEmail: 'Enter your email address first.',
  oauthFailed: 'Sign-in didn’t finish. Try again or sign in with email.',
  invalidCredentials: 'Check your email and password and try again.',
  authRateLimited: 'Too many attempts. Wait a few minutes and try again.',
  invalidEmailError: 'Enter a valid email address.',
  shortPasswordError: 'Password must be at least 6 characters.',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  accountSectionTitle: 'Account',
  signedInAs: 'Signed in as',
  authSubtitle:
    'Sync Workplaces across devices. The cloud keeps the latest synced copy, not a history of backups.',
  allWorkplacesTitle: 'Workplaces',
  workplaces: 'Cloud Workplaces',
  noWorkplaces: 'No cloud workplaces',
  localWorkplaces: 'Local Workplaces',
  noLocalWorkplaces: 'No local-only workplaces',
  publish: 'Turn on sync',
  download: 'Download',
  syncNow: 'Sync now',
  retrySync: 'Retry sync',
  syncSuccess: 'Workplace synced.',
  searchDescription: 'Sign in, sync Workplaces across devices, and manage connected devices.',
  syncConflictsNotice: (count: number) =>
    count === 1
      ? 'Sync finished with 1 conflict to review.'
      : `Sync finished with ${count} conflicts to review.`,
  syncValidationNotice: (count: number) =>
    count === 1
      ? 'Sync finished, but 1 change could not be uploaded.'
      : `Sync finished, but ${count} changes could not be uploaded.`,
  syncConflictsAndValidationNotice: (conflictCount: number, failureCount: number) =>
    `Sync finished with ${conflictCount} ${conflictCount === 1 ? 'conflict' : 'conflicts'} and ${failureCount} ${failureCount === 1 ? 'unsent change' : 'unsent changes'} to review.`,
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
  publishing: 'Turning on sync…',
  cloudExpiredBanner:
    'The cloud copy expired after the 30-day retention period and was permanently deleted. Your local Workplace is preserved on this device as local-only and will not auto-publish, merge, or erase.',
  pendingDeletionsHeader: 'Pending cloud deletions',
  pendingDeletionDeadlineLabel: (formattedDeadline: string) =>
    `Deletes permanently on ${formattedDeadline}`,
  pendingDeletionExpiredLabel: 'Deletion window expired · Permanent deletion pending',
  restoreCloudWorkplace: 'Restore',
  restoreCloudSuccess:
    'Cloud Workplace restored. It is back in normal selection and sync will catch up.',
  refreshDeletionStatus: 'Refresh status',
  removeFromDeviceTitle: 'Remove from this Device',
  removeFromDeviceDesc:
    'Deletes only the local copy and local sync state on this device. Your cloud Workplace and other devices stay untouched.',
  removeFromDeviceConfirmTitle: 'Remove from this Device?',
  removeFromDeviceConfirmMessage: (name: string, isLast: boolean) =>
    isLast
      ? `Removing "${name}" deletes its local copy and local sync state from this device, and opens Setup because it is your only local Workplace. Your cloud Workplace and other devices remain intact.`
      : `Removing "${name}" deletes its local copy and local sync state from this device. Your cloud Workplace and other devices remain intact.`,
  removeFromDeviceConfirmButton: 'Remove from this Device',
  removeFromDeviceUnsyncedWarning: (edits: number, conflicts: number) =>
    `This device has ${edits} pending edits and ${conflicts} conflicts. They will be lost if removed before they sync. Cancel to sync, resolve conflicts, or export a backup first.`,
  removeFromDeviceImpactChanged:
    'Unsynced work changed. Review the removal again before continuing.',
  removeFromDeviceWarning:
    'Removed from this device, but some local cleanup steps had problems. Cloud copy remains available.',
  removeFromDeviceError: (space: string) =>
    `Could not confirm whether the ${space} was removed from this device.`,
  resetCleanupWarning:
    'Signed out, but some local cleanup could not finish. Restart the app to retry it.',
  removeFromDeviceSuccess: 'Workplace removed from this device. Cloud copy remains available.',
  deleteFromCloudAndDeviceTitle: 'Delete from cloud and this Device',
  deleteFromCloudAndDeviceDesc:
    'Locks cloud sync immediately, removes this device’s local copy, and schedules permanent cloud deletion after 30 days.',
  cloudDeleteReviewTitle: 'Delete from cloud and this Device?',
  cloudDeleteReviewBody: (name: string, formattedDeadline: string) =>
    `Requesting cloud deletion for "${name}" immediately locks sync and hides it from new-device selection. Your local copy on this device will be removed and its pending edits will not upload. Other devices keep their local copies with sync paused. You can restore it before the estimated date ${formattedDeadline}, after which all cloud data is permanently deleted.`,
  cloudDeleteDeadlineLabel: (formattedDeadline: string) =>
    `Estimated deletion date: ${formattedDeadline}`,
  cloudDeletePendingEditsCount: (count: number) =>
    count === 1 ? '1 pending edit on this device' : `${count} pending edits on this device`,
  cloudDeleteConflictsCount: (count: number) =>
    count === 1 ? '1 open conflict on this device' : `${count} open conflicts on this device`,
  cloudDeleteTypeToConfirmLabel: (name: string) => `Type "${name}" to confirm deletion`,
  cloudDeleteConfirmButton: 'Delete from cloud and this Device',
  cloudDeleteSuccess: (formattedDeadline: string) =>
    `Cloud deletion requested and local copy removed. You can restore it from Cloud Account before ${formattedDeadline}.`,
  deletionPendingError: 'This cloud Workplace is pending deletion and sync is locked.',
  deletionExpiredError: 'The 30-day restore window has expired for this cloud Workplace.',
  onThisDevice: 'On this device',
  synced: 'Synced',
  localOnlyBadge: 'Local only',
  cloudOnlyBadge: 'In cloud',
  activeBadge: 'Active',
  syncingBadge: 'Syncing…',
  syncPendingStatus: 'Changes waiting to sync',
  syncStatusUnavailable: 'Sync status unavailable',
  syncConflictsStatus: 'Conflicts need review',
  syncValidationStatus: 'Unsent edits need review',
  syncErrorStatus: 'Sync error',
  pendingEditsBadge: (count: number) => (count === 1 ? '1 pending edit' : `${count} pending edits`),
  failedEditsBadge: (count: number) =>
    count === 1 ? '1 unsent edit needs review' : `${count} unsent edits need review`,
  conflictsBadge: (count: number) => (count === 1 ? '1 conflict' : `${count} conflicts`),
  openWorkplace: 'Open',
  downloadSuccessWithAction: (name: string) => `"${name}" downloaded to this device.`,
  enableCloudSyncTitle: 'Enable cloud sync',
  enableCloudSyncDesc:
    'Upload this Workplace to your Cloud Account to keep it in sync across devices.',
  enableCloudSyncSignInDesc: 'Sign in to Cloud Account to sync this Workplace across devices.',
  enableCloudSyncButton: 'Enable cloud sync',
  signInToSyncButton: 'Sign in to sync',
  disclosureTitle: 'Before you turn on cloud sync',
  disclosureAccount: (account: string) => `Destination account: ${account}`,
  disclosureBody:
    'Cloud sync stores this Workplace on our servers without end-to-end encryption. It includes accounts, transactions, budgets, planned payments, settings, history, and Person details such as email addresses, phone numbers, payment handles and notes. Gmail messages, inbox records, raw SMS, device preferences and derived balances stay on this device. Upload may take time; interruption can leave sync setup incomplete. Return here to retry.',
  signOutRemovedNames: (names: string) => `Removed from this device: ${names}`,
  signOutRetainedNames: (names: string) => `Kept on this device: ${names}`,
  signOutPausedCount: (count: number) => `${count} spaces have sync paused or off`,
  privacyPolicyLink: 'Read privacy policy',
  confirmPublish: 'Turn on cloud sync',
  cancel: 'Cancel',
  publishSuccess: 'Workplace is now synced.',
  downloadSuccess: 'Cloud Workplace downloaded to this device.',
  signOutReviewTitle: 'Sign out of Cloud Account?',
  signOutReviewBody:
    'Signing out removes cloud-synced Workplaces and sync state from this device, and signs out your cloud account. Your local-only Workplaces stay untouched on this device, and accepted cloud Workplaces remain safe in the cloud for when you sign in again.',
  signOutLocalPreservedNote: (count: number) =>
    count === 1
      ? '1 local-only Workplace will stay untouched on this device.'
      : `${count} local-only Workplaces will stay untouched on this device.`,
  signOutSyncedRemovedCount: (count: number) =>
    count === 1
      ? '1 synced Workplace will be removed from this device'
      : `${count} synced Workplaces will be removed from this device`,
  signOutUnsyncedWarning:
    'Some synced Workplaces have unsynced changes or conflicts on this device. Sync them or export a backup first so they are not lost.',
  signOutLocalOnlyWarning:
    'Local-only Workplaces will stay on this device and are not affected by signing out.',
  signOutLocalOnlyCount: (count: number) => `Local-only Workplaces kept: ${count}`,
  signOutPendingEditsCount: (count: number) =>
    count === 1 ? '1 pending edit' : `${count} pending edits`,
  signOutPendingPublishesCount: (count: number) =>
    count === 1 ? '1 interrupted sync setup' : `${count} interrupted sync setupes`,
  signOutConflictsCount: (count: number) =>
    count === 1 ? '1 open conflict' : `${count} open conflicts`,
  signOutFailedUploadsCount: (count: number) =>
    count === 1 ? '1 unsent edit' : `${count} unsent edits`,
  signOutBackupLimits:
    'This unencrypted backup includes selected local records, but not sync queues, conflict versions, or sync settings. Resolve conflicts before signing out. Store the backup securely.',
  signOutReturnToReview: 'Return to sign-out review',
  signOutExportBackup: 'Export backup',
  signOutSyncBefore: 'Sync before signing out',
  signOutSyncingLabel: 'Syncing changes…',
  signOutSyncCleanNotice: 'All cloud changes are up to date.',
  signOutSyncIncompleteWarning:
    'Some pending edits, conflicts, or unsent changes remain. Review them before signing out.',
  signOutTypeToConfirmLabel: 'Type SIGN OUT to discard unsynced changes',
  signOutTypeToConfirmToken: 'SIGN OUT',
  signOutConfirmReset: 'Sign out',
  signOutSuccess: 'Signed out of Cloud Account.',
  devicesTitle: 'Connected devices',
  devicesEmpty: 'No connected devices found.',
  thisDeviceBadge: 'This device',
  deviceLastSeen: (formatted: string) => `Last active ${formatted}`,
  deviceSignedOut:
    'This device was removed from cloud sync and signed out. Local data is still available. To reconnect, choose Allow again on another device.',
  revokeDevice: 'Remove',
  revokeDeviceConfirmTitle: 'Remove device?',
  revokeDeviceConfirmMessage: (name: string) =>
    `“${name}” will lose cloud sync. Updated apps sign out when they next check online. Downloaded data stays accessible. You can allow this installation again from another device.`,
  revokeDeviceSuccess: 'Device removed from cloud sync.',
  unknownDeviceName: 'Unnamed device',
  dashboardConflictsTitle: (count: number) =>
    count === 1 ? '1 sync conflict needs review' : `${count} sync conflicts need review`,
  dashboardConflictsBody: 'Other edits keep syncing, but this record needs your choice.',
  dashboardAuthTitle: 'Cloud sync paused — sign in required',
  dashboardAuthBody: 'Sign in again to resume syncing this Workplace.',
  dashboardErrorTitle: 'Cloud sync hit an error',
  dashboardReviewAction: 'Review',
  dashboardSignInAction: 'Sign in',
  dashboardRetryAction: 'Retry',
  profileStatusFailed: 'Could not check account status. Try again when online.',
  profileSaveFailed: 'Could not save your name. Try again.',
  profileNameRequired: 'Enter a display name to continue.',
  profileAccountChanged: 'The signed-in account changed. Try again.',
  profileNameLabel: 'Display name',
  profileDisclosure:
    'Your display name will be saved with your cloud account. Your local Spaces stay on this device until you turn on sync for each one.',
  profileConflict: 'Choose the name to use on this device and your account.',
  profileDeviceName: (name: string) => `This device: ${name}`,
  profileAccountName: (name: string) => `Account: ${name}`,
  profileUseDevice: 'Save local name to account',
  profileUseAccount: 'Use account name here',
  profileMissing:
    'Your account has no display name. Choose one to save to your account and this device.',
  profileSave: 'Save display name',
  profileConnected: 'Connected profile',
  profileLocal: 'Local profile on this device',
  spacesStayLocal:
    'Signing in does not sync your local Spaces. Turn on sync for each Space you want to upload.',
  devicesLoadFailed: 'Could not load connected devices.',
  setupCloudChecking: 'Checking your cloud account…',
  setupCloudLoading: 'Loading cloud spaces…',
  setupCloudTimeout:
    'The cloud check timed out. Check your connection and try again, or restore a local backup below.',
  cloudLoadFailed: 'Could not load cloud Spaces.',
  setupCloudRestoreTitle: 'Sign in to your account',
  setupNameRequired: 'Choose a display name above before downloading a Workplace.',
  setupCloudRestoreSubtitle:
    'Choose a Workplace to download or start fresh if your account is empty.',
  notConfigured: 'Cloud account is not configured for this build.',
  confirmationRequired: 'Check your email to confirm your account before signing in.',
  authRequiredError: 'Sign in to access your cloud account.',
  installationRevokedStatus: 'Installation removed',
  installationRevokedError:
    'This installation was removed from this account and cannot register again until you choose Allow again in Registered devices on another device.',
  deviceNotEnrolledError:
    'This installation is not registered for cloud sync. If it was removed, signing in again will not restore its registration.',
  accessDeniedError: 'You do not have permission to access these cloud workplaces.',
  disclosureRequiredError: 'Review and accept the cloud sync privacy notice first.',
  alreadyPublishedError: 'This Workplace is already is now synced.',
  alreadyLocalError: 'This cloud Workplace is already on this device.',
  error: 'Unable to access cloud account',
};
