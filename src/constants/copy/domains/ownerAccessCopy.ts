import { getActiveCopyTone } from '@/src/constants/copy/copyTone';

const classic = {
  checking: 'Checking the cloud account…',
  ownerUnknown: 'Cloud owner unknown. Export a backup before trying account recovery.',
  signedOut: 'Sign in to the cloud account that owns this Space.',
  accountMismatch: 'This Space belongs to a different cloud account.',
  accountError: 'Could not check the cloud account. Try again.',
  retry: 'Retry account check',
  cannotOpen:
    'This Space cannot be opened with the current cloud account. Open the Space picker for recovery options.',
  keepData: 'Keep your local data',
  exportTitle: 'Back up local records',
  exportSubtitle: 'Save a backup before signing in or restoring from the cloud.',
  exportError: 'Could not export backup.',
  exportRetry: 'Backup could not be saved. Try again.',
  exportDone: 'Backup prepared. Check the destination you selected.',
  reconcileTitle: 'Check this account for matching cloud Spaces',
  reconcileSubtitle: 'A match lets the app safely identify the owner of a legacy Space.',
  reconcileDone: (count: number) =>
    count === 1
      ? 'Verified the cloud owner for 1 Space.'
      : `Verified cloud ownership for ${count} Spaces.`,
  reconcileNoMatch: 'No cloud owner matched. You can still export a local backup.',
  reconcileError: 'Could not verify ownership. Sign in to the owning account and try again.',
};
const friendly: typeof classic = {
  ...classic,
  ownerUnknown:
    'We could not identify this Space’s cloud owner. Save a backup before trying account recovery.',
  signedOut: 'Sign in to the account that owns this Space.',
  accountMismatch: 'This Space belongs to another cloud account.',
  keepData: 'Keep a copy of your data',
  exportSubtitle: 'Save a backup before you sign in or restore from the cloud.',
};
export const ownerAccessCopy = () => (getActiveCopyTone() === 'classic' ? classic : friendly);
