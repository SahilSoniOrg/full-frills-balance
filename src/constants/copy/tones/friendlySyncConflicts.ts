export const FRIENDLY_SYNC_CONFLICTS_STRINGS = {
  screenTitle: 'Sync conflicts',
  settingsSectionHeader: 'Cloud sync',
  reviewRowTitle: 'Review sync issues',
  reviewRowSubtitleEmpty: 'No sync issues to review',
  reviewRowSubtitleOpen: (count: number) =>
    count === 1 ? '1 sync issue needs review' : `${count} sync issues need review`,
  scopeSummary: (workplaceName: string, count: number) =>
    count === 1
      ? `1 open conflict in ${workplaceName}`
      : `${count} open conflicts in ${workplaceName}`,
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
  discardFailedAction: 'Keep edits on this device',
  discardFailedActionConfirmTitle: 'Keep these edits on this device?',
  discardFailedActionConfirmMessage:
    'This removes the unsent upload. Your data on this device stays unchanged, and the cloud keeps its last accepted version. Dependent uploads will be checked.',
  discardFailedActionSuccess:
    'The upload was removed. Your data on this device remains unchanged and the cloud keeps its last accepted version.',
  discardFailedActionInvalidated: (count: number) =>
    count === 1
      ? 'The upload was removed. 1 dependent change needs review because a required cloud record is missing.'
      : `The upload was removed. ${count} dependent changes need review because required cloud records are missing.`,

  preservedProposalTitle: 'Unsent proposal from an earlier cloud copy',
  preservedProposalDetail:
    'This proposal may not be in your data on this device. Recreate the edit manually if you still need it, or discard the proposal.',
  discardPreservedProposal: 'Discard proposal',
  discardPreservedProposalConfirmTitle: 'Discard this saved proposal?',
  discardPreservedProposalConfirmMessage:
    'This permanently removes the saved proposal from this device. Your data on this device stays as it is. This cannot be undone.',
  discardPreservedProposalSuccess:
    'Discarded the saved proposal. Your data on this device is unchanged.',
  discardPreservedProposalInvalidated: (count: number) =>
    count === 1
      ? 'Discarded the saved proposal. 1 dependent change needs review because a required cloud record is missing.'
      : `Discarded the saved proposal. ${count} dependent changes need review because required cloud records are missing.`,
  cloudDeletedBadge: 'Deleted in cloud',
  cloudDeletedNote:
    'Another device deleted this record in the cloud. Keeping your version will reinstate it if valid.',
  cloudDeletedNoReinstateNote: 'Another device deleted this record in the cloud.',
  keepCloud: 'Keep cloud',
  keepMine: 'Keep mine',
  keepMineUnavailable: 'Keep mine unavailable',
  keepMineUnavailableNote:
    'This scheduled posting already has a different posting in the cloud. Keep the cloud version, or discard your local edit.',
  keepCloudSuccess: 'Kept the accepted cloud version.',
  keepMineApplied: 'Kept your version and synced it to the cloud.',
  keepMineQueued: 'Kept your version. It is queued to sync when online.',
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
  actionDelete: 'Delete',
  actionCreate: 'Create',
  actionEdit: 'Edit',
  revisionLabel: (revision: number) => `Cloud rev ${revision}`,
  baseRevisionLabel: (revision: number | null) =>
    revision !== null ? `Based on rev ${revision}` : 'New local edit',
  entityLabels: {
    workplace: 'Space details',
    workplace_settings: 'Space settings',
    account: 'Account',
    account_matcher: 'Account rule',
    budget: 'Budget',
    planned_payment: 'Planned payment',
    journal: 'Transaction',
    person: 'Person',
    person_account: 'Person account link',
    open_item: 'Open balance item',
    settlement_allocation: 'Settlement allocation',
    inbox_record: 'Inbox record',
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
      detail: 'Another device posted this scheduled posting with different entries.',
    },
  },
};
