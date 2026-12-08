import { WorkplaceId } from '@/src/types/ids';
import type { WorkplacePreferencesStore } from '../WorkplacePreferencesStore';

/** Insight dismissal — workplace bag. */
export class InsightPreferences {
  constructor(private readonly workplace: WorkplacePreferencesStore) {}

  dismissedPatternIds(workplaceId: WorkplaceId): string[] {
    return this.workplace.getSnapshot(workplaceId).dismissedPatternIds;
  }
}
