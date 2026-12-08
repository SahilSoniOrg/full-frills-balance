import type { AccountId, WorkplaceId } from '@/src/types/ids';
import type { AccountMatcherSuppression } from '@/src/types/syncedWorkplacePreferences';
import type { WorkplacePreferencesStore } from '../WorkplacePreferencesStore';

/** Persistent matcher dismissals and forget actions, scoped to one Workplace. */
export class AccountMatcherPreferences {
  constructor(private readonly workplace: WorkplacePreferencesStore) {}

  list(workplaceId: WorkplaceId, accountId?: AccountId): AccountMatcherSuppression[] {
    const suppressions = this.workplace.getSnapshot(workplaceId).accountMatcherSuppressions ?? [];
    return accountId
      ? suppressions.filter(suppression => suppression.accountId === accountId)
      : suppressions;
  }
}
