import { CLASSIC_SYNC_PROJECTION } from '@/src/constants/copy/classic/domains/syncProjection';
import { FRIENDLY_SYNC_PROJECTION } from '@/src/constants/copy/tones/friendlySyncProjection';
import { getActiveCopyTone } from '@/src/constants/copy/copyTone';
import { getGlobalSyncStatus, subscribeGlobalSyncStatus } from '@/src/services/sync/syncStatus';
import { insightService } from '@/src/services/insight/InsightService';
import type { Insight } from '@/src/services/insight/insightTypes';
import { preferences } from '@/src/services/preferences';
import type { WorkplaceId } from '@/src/types/ids';

function prompt(copy: typeof CLASSIC_SYNC_PROJECTION): Insight[] {
  return [
    {
      id: 'cloud-backup-prompt',
      type: 'cloud-backup',
      severity: 'low',
      message: copy.syncPromptTitle,
      description: copy.syncPromptDescription,
      suggestion: copy.syncPromptSuggestion,
      journalIds: [],
    },
  ];
}
const CLASSIC = prompt(CLASSIC_SYNC_PROJECTION);
const FRIENDLY = prompt(FRIENDLY_SYNC_PROJECTION);
const EMPTY: Insight[] = [];

class CloudBackupInsightService {
  private listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;

  observe(workplaceId: WorkplaceId, dismissed: boolean): Insight[] {
    const sync = getGlobalSyncStatus();
    if (!sync.configured || sync.observation !== 'ready') return EMPTY;
    const status = sync.byWorkplace.get(workplaceId);
    if (!status || status.health !== 'local_only') return EMPTY;
    if (
      preferences.insights.dismissedPatternIds(workplaceId).includes('cloud-backup-prompt') !==
      dismissed
    )
      return EMPTY;
    return getActiveCopyTone() === 'classic' ? CLASSIC : FRIENDLY;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1)
      this.unsubscribe = subscribeGlobalSyncStatus(() => this.notify());
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.unsubscribe?.();
        this.unsubscribe = null;
      }
    };
  }

  async dismiss(workplaceId: WorkplaceId, id: string): Promise<void> {
    await insightService.dismissPattern(workplaceId, id);
    this.notify();
  }

  async restore(workplaceId: WorkplaceId, id: string): Promise<void> {
    await insightService.undismissPattern(workplaceId, id);
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach(listener => listener());
  }
}

export const cloudBackupInsightService = new CloudBackupInsightService();
