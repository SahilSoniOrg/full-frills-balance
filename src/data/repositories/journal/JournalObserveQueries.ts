import { database } from '@/src/data/database/Database';
import Journal from '@/src/data/models/Journal';
import { observeQueryWithModelChanges } from '@/src/data/repositories/observeQueryWithModelChanges';
import { rawSqlExecutor } from '@/src/data/repositories/raw/RawSqlExecutor';
import { JournalDisplayType, JournalStatus } from '@/src/types/enums';
import { JournalId, PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import type { PlainJournal } from '@/src/types/plainDtos';
import {
  ACTIVE_JOURNAL_STATUSES,
  activeJournalStatusSqlPlaceholders,
  isActiveJournalStatus,
} from '@/src/domain/journal/journalStatus';
import { Q } from '@nozbe/watermelondb';
import { map, Observable, of } from 'rxjs';

export interface JournalTimelineDateRange {
  startDate?: number;
  endDate?: number;
  accountId?: string;
  journalIds?: string[];
  plannedPaymentId?: string;
  accountIds?: string[];
}

export interface JournalTimelineQuery {
  workplaceId: WorkplaceId;
  limit: number;
  dateRange?: JournalTimelineDateRange;
  searchQuery?: string;
  status?: JournalStatus[];
  minAmount?: number;
  maxAmount?: number;
  displayType?: string;
}

export type ActiveJournalLedgerStamp = {
  latestActiveJournalAt: number | null;
  /** Count and max updatedAt over active journals — reuse key without hydrating every row. */
  metaRevision: string;
  /** Reuse the same model read for freshness on adapters without SQL. */
  fallbackJournals?: Journal[];
};

export interface JournalTimelineCursor {
  journalDate: number;
  createdAt: number;
  id: JournalId;
}

type TimelineJournalRaw = {
  id: JournalId;
  journal_date: number;
  created_at: number;
  description: string | null;
  notes: string | null;
  currency_code: string;
  status: JournalStatus;
  total_amount: number;
  transaction_count: number;
  display_type: JournalDisplayType;
  planned_payment_id: PlannedPaymentId | null;
};

const JOURNAL_LIST_OBSERVE_COLUMNS = [
  'journal_date',
  'description',
  'notes',
  'currency_code',
  'status',
  'total_amount',
  'transaction_count',
  'display_type',
  'updated_at',
  'deleted_at',
] as const;

/** Reactive journal and account-transaction observation queries. */
export class JournalObserveQueries {
  private get journals() {
    return database.collections.get<Journal>('journals');
  }

  /** Full linked activity for detail summaries; intentionally independent of timeline pagination. */
  observeByPlannedPayment(workplaceId: WorkplaceId, plannedPaymentId: PlannedPaymentId) {
    return this.journals
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('planned_payment_id', plannedPaymentId),
        Q.where('deleted_at', Q.eq(null)),
      )
      .observeWithColumns([
        ...JOURNAL_LIST_OBSERVE_COLUMNS,
        'planned_payment_id',
        'original_journal_id',
      ]);
  }

  observeTimeline(query: JournalTimelineQuery) {
    return this.timelineQuery(query).observeWithColumns([...JOURNAL_LIST_OBSERVE_COLUMNS]);
  }

  /** Bounded plain records avoid populating the model cache during full-history exports. */
  async fetchTimelinePage(
    query: Omit<JournalTimelineQuery, 'limit'>,
    page: { limit: number; createdBefore: number; cursor?: JournalTimelineCursor },
  ): Promise<{ journals: PlainJournal[]; nextCursor?: JournalTimelineCursor }> {
    if (query.dateRange?.accountIds?.length === 0 || query.dateRange?.journalIds?.length === 0) {
      return { journals: [] };
    }
    const clauses: Q.Clause[] = [Q.where('created_at', Q.lte(page.createdBefore))];
    const { cursor } = page;
    if (cursor) {
      clauses.push(
        Q.or(
          Q.where('journal_date', Q.lt(cursor.journalDate)),
          Q.and(
            Q.where('journal_date', cursor.journalDate),
            Q.where('created_at', Q.lt(cursor.createdAt)),
          ),
          Q.and(
            Q.where('journal_date', cursor.journalDate),
            Q.where('created_at', cursor.createdAt),
            Q.where('id', Q.lt(cursor.id)),
          ),
        ),
      );
    }
    const rows: TimelineJournalRaw[] = await this.timelineQuery({ ...query, limit: page.limit })
      .extend(...clauses)
      .unsafeFetchRaw();
    const last = rows.length === page.limit ? rows[rows.length - 1] : undefined;
    return {
      journals: rows.map(row => ({
        id: row.id,
        journalDate: row.journal_date,
        createdAt: row.created_at,
        description: row.description ?? undefined,
        notes: row.notes ?? undefined,
        currencyCode: row.currency_code,
        status: row.status,
        totalAmount: row.total_amount,
        transactionCount: row.transaction_count,
        displayType: row.display_type,
        plannedPaymentId: row.planned_payment_id ?? undefined,
      })),
      nextCursor: last
        ? { journalDate: last.journal_date, createdAt: last.created_at, id: last.id }
        : undefined,
    };
  }

  private timelineQuery({
    workplaceId,
    limit,
    dateRange,
    searchQuery,
    status,
    minAmount,
    maxAmount,
    displayType,
  }: JournalTimelineQuery) {
    const clauses: Q.Clause[] = [
      Q.experimentalJoinTables(['transactions']),
      Q.where('workplace_id', workplaceId),
      Q.where('deleted_at', Q.eq(null)),
      Q.where('status', Q.oneOf(status || [...ACTIVE_JOURNAL_STATUSES])),
      Q.sortBy('journal_date', 'desc'),
      Q.sortBy('created_at', 'desc'),
      Q.sortBy('id', 'desc'),
      Q.take(limit),
    ];

    const accountIds = dateRange?.accountIds || (dateRange?.accountId ? [dateRange.accountId] : []);
    if (accountIds.length > 0 && !dateRange?.plannedPaymentId) {
      clauses.push(
        Q.on('transactions', [
          Q.where('workplace_id', workplaceId),
          Q.where('account_id', Q.oneOf(accountIds)),
          Q.where('deleted_at', Q.eq(null)),
        ]),
      );
    }

    if (dateRange) {
      if (dateRange.startDate !== undefined) {
        clauses.push(Q.where('journal_date', Q.gte(dateRange.startDate)));
      }
      if (dateRange.endDate !== undefined) {
        clauses.push(Q.where('journal_date', Q.lte(dateRange.endDate)));
      }
      if (dateRange.journalIds?.length) {
        clauses.push(Q.where('id', Q.oneOf(dateRange.journalIds)));
      }
      if (dateRange.plannedPaymentId) {
        clauses.push(Q.where('planned_payment_id', Q.eq(dateRange.plannedPaymentId)));
      }
    }

    const query = searchQuery?.trim();
    if (query) {
      clauses.push(
        Q.or(
          Q.where('description', Q.like(`%${Q.sanitizeLikeString(query)}%`)),
          Q.where('notes', Q.like(`%${Q.sanitizeLikeString(query)}%`)),
        ),
      );
    }

    if (minAmount !== undefined) clauses.push(Q.where('total_amount', Q.gte(minAmount)));
    if (maxAmount !== undefined) clauses.push(Q.where('total_amount', Q.lte(maxAmount)));
    if (displayType) clauses.push(Q.where('display_type', Q.eq(displayType)));

    return this.journals.query(...clauses);
  }

  observeByIdsWithDeleted(workplaceId: WorkplaceId, journalIds: JournalId[]) {
    if (journalIds.length === 0) {
      return of([] as Journal[]);
    }

    return this.journals
      .query(Q.where('id', Q.oneOf(journalIds)), Q.where('workplace_id', workplaceId))
      .observeWithColumns([...JOURNAL_LIST_OBSERVE_COLUMNS]);
  }

  observeById(workplaceId: WorkplaceId, journalId: string, includeDeleted: boolean = false) {
    const clauses = [Q.where('id', journalId), Q.where('workplace_id', workplaceId)];
    if (!includeDeleted) {
      clauses.push(Q.where('deleted_at', Q.eq(null)));
    }

    return this.journals
      .query(...clauses)
      .observeWithColumns([...JOURNAL_LIST_OBSERVE_COLUMNS])
      .pipe(map(journals => journals[0] || null));
  }

  observeByIds(workplaceId: WorkplaceId, journalIds: JournalId[]) {
    if (journalIds.length === 0) return of([] as Journal[]);
    return this.journals
      .query(
        Q.where('id', Q.oneOf(journalIds)),
        Q.where('workplace_id', workplaceId),
        Q.where('deleted_at', Q.eq(null)),
      )
      .observeWithColumns([...JOURNAL_LIST_OBSERVE_COLUMNS]);
  }

  observeStatusMeta(workplaceId: WorkplaceId) {
    return this.journals
      .query(Q.where('deleted_at', Q.eq(null)), Q.where('workplace_id', workplaceId))
      .observeWithColumns(['status', 'deleted_at', 'journal_date', 'updated_at', 'total_amount']);
  }

  async fetchStatusMeta(workplaceId: WorkplaceId): Promise<Journal[]> {
    return this.journals
      .query(Q.where('deleted_at', Q.eq(null)), Q.where('workplace_id', workplaceId))
      .fetch();
  }

  deriveActiveJournalLedgerStampFromMeta(journals: Journal[]): ActiveJournalLedgerStamp {
    let latestActiveJournalAt: number | null = null;
    let maxUpdated = 0;
    let activeCount = 0;
    for (const journal of journals) {
      if (journal.deletedAt) continue;
      if (!isActiveJournalStatus(journal.status)) continue;
      activeCount += 1;
      if (latestActiveJournalAt === null || journal.journalDate > latestActiveJournalAt) {
        latestActiveJournalAt = journal.journalDate;
      }
      const updatedAt =
        journal.updatedAt instanceof Date
          ? journal.updatedAt.getTime()
          : Number(journal.updatedAt ?? 0);
      if (updatedAt > maxUpdated) maxUpdated = updatedAt;
    }
    return {
      latestActiveJournalAt,
      metaRevision: `${activeCount}:${maxUpdated}`,
    };
  }

  async fetchActiveJournalLedgerStamp(workplaceId: WorkplaceId): Promise<ActiveJournalLedgerStamp> {
    const placeholders = activeJournalStatusSqlPlaceholders();
    const rows = await rawSqlExecutor.query<{
      latest: number | null;
      max_updated: number | null;
      active_count: number | null;
    }>(
      `SELECT MAX(journal_date) AS latest, MAX(updated_at) AS max_updated, COUNT(*) AS active_count
       FROM journals
       WHERE workplace_id = ? AND deleted_at IS NULL AND status IN (${placeholders})`,
      [workplaceId, ...ACTIVE_JOURNAL_STATUSES],
    );
    if (rows === null) {
      const fallbackJournals = await this.fetchStatusMeta(workplaceId);
      return { ...this.deriveActiveJournalLedgerStampFromMeta(fallbackJournals), fallbackJournals };
    }
    const row = rows[0];
    const latest = row?.latest != null && Number.isFinite(row.latest) ? Number(row.latest) : null;
    const maxUpdated =
      row?.max_updated != null && Number.isFinite(row.max_updated) ? Number(row.max_updated) : 0;
    const count =
      row?.active_count != null && Number.isFinite(row.active_count) ? Number(row.active_count) : 0;
    return {
      latestActiveJournalAt: latest,
      metaRevision: `${count}:${maxUpdated}`,
    };
  }

  observeActiveJournalLedgerStamp(workplaceId: WorkplaceId): Observable<ActiveJournalLedgerStamp> {
    return new Observable(subscriber => {
      let disposed = false;
      let emitGeneration = 0;
      const emit = async () => {
        const generation = ++emitGeneration;
        if (disposed) return;
        try {
          const stamp = await this.fetchActiveJournalLedgerStamp(workplaceId);
          if (disposed || generation !== emitGeneration) return;
          subscriber.next(stamp);
        } catch (error) {
          if (!disposed) subscriber.error(error);
        }
      };
      void emit();
      const onJournalChange = (changes: readonly { record: Journal }[]) => {
        if (changes.some(({ record }) => record.workplaceId === workplaceId)) {
          void emit();
        }
      };
      const unsubscribe = this.journals.experimentalSubscribe(onJournalChange);
      return () => {
        disposed = true;
        emitGeneration += 1;
        unsubscribe();
      };
    });
  }

  observePlannedInRange(workplaceId: WorkplaceId, startDate: number, endDate: number) {
    return observeQueryWithModelChanges(
      this.journals.query(
        Q.where('workplace_id', workplaceId),
        Q.where('status', JournalStatus.PLANNED),
        Q.where('journal_date', Q.gte(startDate)),
        Q.where('journal_date', Q.lte(endDate)),
        Q.where('deleted_at', Q.eq(null)),
      ),
    );
  }

  observeAllPlanned(workplaceId: WorkplaceId) {
    return this.journals
      .query(
        Q.where('workplace_id', workplaceId),
        Q.where('status', JournalStatus.PLANNED),
        Q.where('deleted_at', Q.eq(null)),
      )
      .observeWithColumns([
        'status',
        'journal_date',
        'total_amount',
        'currency_code',
        'deleted_at',
        'planned_payment_id',
        'updated_at',
      ]);
  }
}

export const journalObserveQueries = new JournalObserveQueries();
