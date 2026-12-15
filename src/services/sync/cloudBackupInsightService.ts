import { CLOUD_ACCOUNT_STRINGS } from '@/src/constants/copy/domains/cloudAccountStrings';
import { insightService } from '@/src/services/insight/InsightService';
import type { Insight } from '@/src/services/insight/insightTypes';
import { preferences } from '@/src/services/preferences';
import type { WorkplaceId } from '@/src/types/ids';
import { cloudAuthService } from './CloudAuthService';
import { isSupabaseConfigured } from './supabaseClient';

const INSIGHT: Insight = {
  id: 'cloud-backup-prompt',
  type: 'cloud-backup',
  severity: 'low',
  message: CLOUD_ACCOUNT_STRINGS.hubBackupTitle,
  description: CLOUD_ACCOUNT_STRINGS.hubBackupDescription,
  suggestion: CLOUD_ACCOUNT_STRINGS.hubBackupSuggestion,
  journalIds: [],
};
const EMPTY: Insight[] = [];
const PROMPT = [INSIGHT];

class CloudBackupInsightService {
  private listeners = new Set<() => void>();
  private signedOut = false;
  private unsubscribeAuth: (() => void) | null = null;
  private generation = 0;

  observe(workplaceId: WorkplaceId, dismissed: boolean): Insight[] {
    if (!this.signedOut) return EMPTY;
    return preferences.insights.dismissedPatternIds(workplaceId).includes(INSIGHT.id) === dismissed
      ? PROMPT
      : EMPTY;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.generation++;
        this.unsubscribeAuth?.();
        this.unsubscribeAuth = null;
        this.signedOut = false;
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

  private start(): void {
    if (!isSupabaseConfigured()) return;
    const generation = ++this.generation;
    let authEventReceived = false;
    try {
      this.unsubscribeAuth = cloudAuthService.subscribeToAuthStateChange(session => {
        if (this.generation !== generation) return;
        authEventReceived = true;
        this.setSignedOut(!session);
      });
      void cloudAuthService
        .getSession()
        .then(session => {
          if (this.generation === generation && !authEventReceived) this.setSignedOut(!session);
        })
        .catch(() => undefined);
    } catch {
      // Configuration or auth initialization can fail before the client is available.
    }
  }

  private setSignedOut(signedOut: boolean): void {
    if (this.signedOut === signedOut) return;
    this.signedOut = signedOut;
    this.notify();
  }

  private notify(): void {
    this.listeners.forEach(listener => listener());
  }
}

export const cloudBackupInsightService = new CloudBackupInsightService();
