export const SYNC_CONFLICTS_STRINGS = {
  screenTitle: 'Sync conflicts',
  removedTitle: 'This device was removed',
  removedBody:
    'You can still use this Space locally. Changes won’t sync until you select Allow again on another device and sign back in.',
  reconnectTitle: 'This device has reconnected',
  recoveryTitle: 'Review local changes',
  recoveryCount: (count: number) =>
    count === 1 ? '1 local change needs review' : `${count} local changes need review`,
  recoveryBody: (count: number) =>
    count === 1
      ? 'This Space shows the cloud version. We saved 1 local change for you to review before it syncs.'
      : `This Space shows the cloud versions. We saved ${count} local changes for you to review before they sync.`,
  reviewChanges: 'Review changes',
  later: 'Later',
  keepCloudVersion: 'Keep cloud version',
  applyLocal: 'Apply local change',
  addTransaction: 'Add transaction',
  discardTransaction: 'Discard local transaction',
  discardLocal: 'Discard local change',
  discardGroup: 'Discard related changes',
  discardRemaining: 'Discard remaining local changes',
  discardRemainingTitle: 'Discard all remaining local changes under review?',
  discardGroupTitle: 'Discard these changes together?',
  discardGroupBody: (count: number) =>
    `This will discard all ${count} local changes in this group. The cloud versions will stay in place.`,
  activityTitle: 'Activity history',
  applyTogether: 'Apply all related changes',
  activityGroupNote:
    'These changes and their activity history belong to one action. Applying or discarding affects everything shown here.',
  groupNote:
    'Discarding removes all the changes listed together below. Applying a change sends only the selected version for sync.',
  creationNote:
    'This record exists only on this device. Add it to your Space or discard the saved copy.',
  recoveryNote:
    'The cloud version is in your Space. Apply this local change to replace it, or keep the cloud version.',
  reviewedTitle: 'Review complete',
  reviewedBody: (name: string) => `All changes in ${name} have been reviewed and synced.`,
  reviewPendingTitle: 'Changes reviewed',
  reviewPendingBody: 'Sync hasn’t finished yet. Check the sync status for this Space.',
  reviewPausedBody: 'Sync is off for this Space. Turn it on to send any changes you kept.',
  savedForSync: 'Local change queued for sync.',
  discardedLocal: 'Local change discarded.',
  discardedGroup: 'Related local changes discarded.',
  settingsSectionHeader: 'Cloud sync',
  reviewRowTitle: 'Review sync issues',
  reviewRowSubtitleEmpty: 'No sync issues to review',
  reviewRowSubtitleOpen: (count: number) =>
    count === 1 ? '1 sync issue needs review' : `${count} sync issues need review`,

  scopeSummary: (workplaceName: string, count: number) =>
    count === 1 ? `1 sync issue in ${workplaceName}` : `${count} sync issues in ${workplaceName}`,

  blockedEditsNotice: (count: number) =>
    count === 1
      ? '1 newer local edit is waiting on a sync issue. Other records continue syncing.'
      : `${count} newer local edits are waiting on sync issues. Other records continue syncing.`,

  notSyncedTitle: 'Sync is not enabled here',
  notSyncedSubtitle: (workplaceName: string) =>
    `${workplaceName} is stored only on this device. Enable cloud sync in Cloud Account to review sync conflicts.`,
  openCloudAccount: 'Open Cloud Account',

  emptyTitle: 'No sync conflicts',
  emptySubtitle: (workplaceName: string) => `No sync issues to review in ${workplaceName}.`,

  loadError: 'Could not load sync conflicts.',
  resolveError: 'Could not resolve this sync conflict. Please try again.',
  retry: 'Try again',
  failedActionsTitle: 'Unsent edits',
  repairFailedAction: (name: string) => `Open ${name} to edit`,
  repairUnavailable:
    'This upload cannot be repaired here yet. Keep your data on this device. You can also export your data from settings.',
  repairNote:
    'You can edit this record locally, but newer edits remain blocked. This upload cannot be repaired here yet. Keep your data on this device. You can also export your data from settings.',
  previousPage: 'Previous',
  nextPage: 'Next',
  pageLabel: (page: number, total: number) => `Page ${page} of ${total}`,

  failedActionSavedNote: 'This local change remains on this device and has not reached the cloud.',
  failedActionMoreRecords: (count: number) => `+${count} more`,
  discardFailedAction: 'Keep edits on this device',
  discardFailedActionConfirmTitle: 'Keep these edits on this device?',
  discardFailedActionConfirmMessage:
    'This removes the unsent upload. Your local books stay unchanged, and the cloud keeps its last accepted version.',
  discardFailedActionSuccess:
    'The upload was removed. Your local books remain unchanged and the cloud keeps its last accepted version.',

  cloudDeletedBadge: 'Deleted in cloud',
  cloudDeletedNote:
    'Another device deleted this record in the cloud. Keeping your version will reinstate it if valid.',
  cloudVersionLabel: 'Cloud version',
  localVersionLabel: 'Your version',
  noFieldDiffsNote: 'No field differences are available.',
  reviewUnavailable:
    'This change cannot be reviewed completely. Refresh or repair the underlying data before choosing.',
  relatedConflictLabel: 'Related conflict',
  affectedWrites: 'Entire affected action',
  affectedWritesNote:
    'Keeping cloud discards every write and closes every conflict in this action. Keeping yours sends this change and any other unblocked writes; other conflicts remain for review.',
  failedRecords: 'Records in this unsent edit',
  reviewBeforeDiscard: 'Review every affected action above before discarding all local conflicts.',
  keepCloud: 'Use cloud',
  keepMine: 'Use mine',
  keepMineUnavailable: 'Keep mine unavailable',
  keepMineUnavailableNote:
    'This scheduled occurrence already has a different posting in the cloud. Keep the cloud version, or discard your local edit.',
  keepCloudSuccess: 'Kept the accepted cloud version.',
  keepMineQueued: 'Kept your version. It will sync to the cloud automatically.',
  keepMineReconflicted: 'The cloud version changed again. Review the updated proposal below.',
  discardMyConflicts: 'Discard my conflicts',
  discardMyConflictsConfirmTitle: 'Discard all local conflicts?',
  discardMyConflictsConfirmMessage: (count: number) =>
    count === 1
      ? 'This discards your 1 disputed local edit and keeps the accepted cloud version. Every remaining write in each affected action will also be discarded.'
      : `This discards your ${count} disputed local edits and keeps the accepted cloud versions. Every remaining write in each affected action will also be discarded.`,
  discardMyConflictsSuccess: (count: number) =>
    count === 1
      ? 'Discarded 1 local conflict and kept the cloud version.'
      : `Discarded ${count} local conflicts and kept the cloud versions.`,

  actionDelete: 'Deleted',
  actionCreate: 'Created',
  actionEdit: 'Edited',

  revisionLabel: (revision: number) => `Cloud v${revision}`,
  baseRevisionLabel: (revision: number | null) =>
    revision !== null ? `Edited from v${revision}` : 'New local edit',

  valueDeleted: 'Deleted',
  valueEmpty: '—',
  valueYes: 'Yes',
  valueNo: 'No',

  fieldLabels: {
    name: 'Name',
    icon: 'Icon',
    description: 'Description',
    amount: 'Amount',
    date: 'Date',
    status: 'Status',
    type: 'Type',
    currency: 'Currency',
    notes: 'Notes',
    email: 'Email',
    archived: 'Archived',
    schedule: 'Schedule',
    nextOccurrence: 'Next date',
    limit: 'Budget limit',
    entries: 'Entries',
    state: 'State',
    category: 'Category',
  },

  entityLabels: {
    workplace: 'Space details',
    workplace_settings: 'Space settings',
    audit_log: 'Activity record',
    account: 'Account',
    account_matcher: 'Account matcher',
    budget: 'Budget',
    planned_payment: 'Planned payment',
    journal: 'Transaction',
    person: 'Person',
    person_account: 'Person account link',
    open_item: 'Open balance item',
    settlement_allocation: 'Settlement allocation',
  },

  valueAbsent: 'Not in cloud',
  reasonLabels: {
    returning_device: {
      badge: 'Saved on this device',
      detail:
        'This change was pending when this device reconnected. Review it before sending it to the cloud.',
    },
    revision_mismatch: {
      badge: 'Changed on another device',
      detail: 'Another device updated this record before your edit synced.',
    },
    accepted_deletion: {
      badge: 'Deleted in cloud',
      detail: 'Another device deleted this record while you edited it locally.',
    },
    unique_constraint: {
      badge: 'Duplicate name or link',
      detail: 'Another cloud record already uses this unique name or account link.',
    },
    invariant_violation: {
      badge: 'Blocked by related change',
      detail: 'An accepted cloud change conflicts with a rule required by your local edit.',
    },
    planned_occurrence_diverged: {
      badge: 'Different scheduled posting',
      detail: 'Another device posted this scheduled occurrence with different entries.',
    },
  },
} as const;
