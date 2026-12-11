export const SYNC_CONFLICTS_STRINGS = {
  screenTitle: 'Sync conflicts',
  settingsSectionHeader: 'Cloud sync',
  reviewRowTitle: 'Review sync issues',
  reviewRowSubtitleEmpty: 'No sync issues to review',
  reviewRowSubtitleOpen: (count: number) =>
    count === 1 ? '1 sync issue needs review' : `${count} sync issues need review`,

  scopeSummary: (workplaceName: string, count: number) =>
    count === 1
      ? `1 sync issue in ${workplaceName}`
      : `${count} sync issues in ${workplaceName}`,

  blockedEditsNotice: (count: number) =>
    count === 1
      ? '1 newer local edit is waiting on a conflicted record. Other records continue syncing.'
      : `${count} newer local edits are waiting on conflicted records. Other records continue syncing.`,

  notSyncedTitle: 'Sync is not enabled here',
  notSyncedSubtitle: (workplaceName: string) =>
    `${workplaceName} is stored only on this device. Enable cloud sync in Cloud Account to review sync conflicts.`,
  openCloudAccount: 'Open Cloud Account',

  emptyTitle: 'No sync conflicts',
  emptySubtitle: (workplaceName: string) =>
    `All synced changes for ${workplaceName} are up to date.`,

  loadError: 'Could not load sync conflicts.',
  resolveError: 'Could not resolve this sync conflict. Please try again.',
  retry: 'Try again',
  failedActionsTitle: 'Unsent edits',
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
  noFieldDiffsNote: 'Both versions modified this record differently.',
  keepCloud: 'Keep cloud',
  keepMine: 'Keep mine',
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
      ? 'This discards your 1 disputed local edit and keeps the accepted cloud version. Conflict-free pending edits will still sync.'
      : `This discards your ${count} disputed local edits and keeps the accepted cloud versions. Conflict-free pending edits will still sync.`,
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

  reasonLabels: {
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
