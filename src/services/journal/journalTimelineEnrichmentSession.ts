import {
  journalEnrichmentQueries,
  type JournalEnrichmentRow,
} from '@/src/data/repositories/journal/JournalEnrichmentQueries';
import Journal from '@/src/data/models/Journal';
import type { JournalTimelineDateRange } from '@/src/data/repositories/journal/JournalObserveQueries';
import { JournalStatus } from '@/src/types/enums';
import { WorkplaceId } from '@/src/types/ids';

function journalsSharePrefix(
  prev: readonly { id: string }[],
  next: readonly { id: string }[],
): boolean {
  if (next.length < prev.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i].id !== next[i].id) return false;
  }
  return true;
}

function journalEnrichmentFingerprint(journal: Journal): string {
  const updatedAt =
    journal.updatedAt instanceof Date
      ? journal.updatedAt.getTime()
      : Number(journal.updatedAt ?? 0);
  return `${journal.id}|${updatedAt}|${journal.totalAmount}|${journal.transactionCount}|${journal.status}`;
}

export type TimelineEnrichmentQueryKey = {
  workplaceId: WorkplaceId;
  dateRange?: JournalTimelineDateRange;
  searchQuery?: string;
  status?: JournalStatus[];
  minAmount?: number;
  maxAmount?: number;
  displayType?: string;
};

export function timelineEnrichmentQueryKey(input: TimelineEnrichmentQueryKey): string {
  return JSON.stringify(input);
}

export class JournalTimelineEnrichmentSession {
  private journals: Journal[] = [];
  private enrichmentRows: JournalEnrichmentRow[] = [];
  private fingerprints = new Map<string, string>();
  private opGeneration = 0;
  private key?: string;

  private clear(): void {
    this.journals = [];
    this.enrichmentRows = [];
    this.fingerprints.clear();
    this.opGeneration += 1;
  }

  /** Accumulates enrichment SQL results; only commits after the fetch for this generation completes. */
  async prepareEnrichment(
    key: string,
    workplaceId: WorkplaceId,
    journals: Journal[],
  ): Promise<{ journals: Journal[]; enrichmentRows: JournalEnrichmentRow[] }> {
    if (this.key !== key) {
      this.clear();
      this.key = key;
    }
    const fingerprints = new Map(
      journals.map(journal => [journal.id, journalEnrichmentFingerprint(journal)]),
    );
    const gen = ++this.opGeneration;

    if (journals.length === 0) {
      this.clear();
      return { journals: [], enrichmentRows: [] };
    }

    const needsFullReset =
      this.journals.length === 0 ||
      journals.length <= this.journals.length ||
      !journalsSharePrefix(this.journals, journals);

    const idsToFetch = journals
      .filter(
        journal =>
          needsFullReset || this.fingerprints.get(journal.id) !== fingerprints.get(journal.id),
      )
      .map(journal => journal.id);
    const fresh = await journalEnrichmentQueries.getEnrichmentDataRaw(workplaceId, idsToFetch);
    if (gen !== this.opGeneration) {
      return { journals: this.journals, enrichmentRows: this.enrichmentRows };
    }

    const replaced = new Set(idsToFetch);
    const kept = needsFullReset
      ? []
      : this.enrichmentRows.filter(row => !replaced.has(row.journal_id));
    this.enrichmentRows = [...kept, ...fresh];
    this.journals = journals;
    this.fingerprints = fingerprints;
    return { journals, enrichmentRows: this.enrichmentRows };
  }
}
