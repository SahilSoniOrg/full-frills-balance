export const SYNC_CONFLICTS_STRINGS = {
  screenTitle: 'Sync conflicts',
  settingsSectionHeader: 'Cloud sync',
  reviewRowTitle: 'Review sync conflicts',
  reviewRowSubtitleEmpty: 'No open sync conflicts',
  reviewRowSubtitleOpen: (count: number) =>
    count === 1 ? '1 open conflict needs review' : `${count} open conflicts need review`,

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
  discardError: 'Could not discard your conflict proposals. Please try again.',
  retry: 'Try again',

  cloudColumnLabel: 'Accepted cloud version',
  localColumnLabel: 'Your local proposal',
  cloudDeletedBadge: 'Deleted in cloud',
  cloudDeletedNote:
    'Another device deleted this record in the cloud. Keeping your version will reinstate it if valid.',
  cloudDeletedNoReinstateNote: 'Another device deleted this record in the cloud.',
  reconflictedBannerTitle: 'Cloud version updated again',
  reconflictedBannerMessage:
    'Another change was accepted in the cloud while you were reviewing. Review the updated cloud state below before choosing again.',

  keepCloud: 'Keep cloud',
  keepMine: 'Keep mine',
  keepCloudSuccess: 'Kept the accepted cloud version.',
  keepMineApplied: 'Kept your version and synced it to the cloud.',
  keepMineQueued: 'Kept your version. It is queued to sync when online.',
  keepMineReconflicted: 'The cloud version changed again. Review the updated proposal below.',

  discardSectionTitle: 'Bulk conflict action',
  discardDescription:
    'Discards all open conflict proposals for this synced space and keeps the accepted cloud versions. Unrelated pending edits are preserved and continue syncing.',
  discardButton: 'Discard my conflicts',
  discardConfirmTitle: 'Discard my conflicts?',
  discardConfirmMessage: (workplaceName: string, count: number) =>
    `This will discard ${count === 1 ? '1 open conflict proposal' : `${count} open conflict proposals`} for ${workplaceName} and keep the accepted cloud versions. Unrelated pending edits will be preserved and continue syncing.`,
  discardConfirmAction: 'Discard my conflicts',
  discardCancelAction: 'Cancel',
  discardSuccess: (discardedCount: number, preservedCount: number) => {
    const discardedText =
      discardedCount === 1 ? '1 conflict proposal' : `${discardedCount} conflict proposals`;
    const preservedText =
      preservedCount > 0
        ? ` ${preservedCount} unrelated pending ${preservedCount === 1 ? 'edit was' : 'edits were'} preserved.`
        : ' Unrelated pending edits remain preserved.';
    return `Discarded ${discardedText}.${preservedText}`;
  },

  invalidatedHeading: 'Blocked dependent actions',
  invalidatedSubheading:
    'These pending local actions depend on a record that no longer exists after conflict resolution. They were not silently discarded, and unrelated pending edits continue syncing.',
  invalidatedDismiss: 'Dismiss notice',

  revisionLabel: (revision: number) => `Cloud rev ${revision}`,
  baseRevisionLabel: (revision: number | null) =>
    revision !== null ? `Based on rev ${revision}` : 'New local edit',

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
      detail: 'Another device posted this scheduled occurrence with different entries.',
    },
  },
} as const;
