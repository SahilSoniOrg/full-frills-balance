import { formatSyncAggregateKey as key } from '@/src/domain/sync/writeBundle';
import {
  stageSyncGroup,
  type AccountingWriteSession,
} from '@/src/data/repositories/AccountingWriteSession';
import { journalPlannedQueries } from '@/src/data/repositories/journal/JournalPlannedQueries';
import { requirePlannedPayment } from '@/src/services/planned-payment/plannedPaymentWorkplace';
import { PlannedPaymentStatus } from '@/src/types/enums';
import { PlannedPaymentId, WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';
import { normalizeToStartOfDay } from '@/src/services/planned-payment/plannedPaymentRecurrence';
import type { PlannedPaymentFxQuote } from './plannedPaymentFx';
import { applyOccurrenceAction } from './plannedOccurrenceActionApplication';
import { findPlanAttachCandidateForOccurrence } from './plannedOccurrenceCaptureMatching';
import { advanceSchedule } from './plannedOccurrenceScheduleAdvance';
import {
  assertActive,
  occurrenceDay,
  type PlannedOccurrenceAction,
  type PlannedOccurrenceSettlement,
} from './plannedOccurrenceSettlementTypes';
import { resolveOccurrenceTransition } from './plannedOccurrenceTransition';

export type {
  PlanCaptureAttachCandidate,
  PlannedOccurrenceAction,
  PlannedOccurrenceSettlement,
} from './plannedOccurrenceSettlementTypes';
export { findPlanAttachCandidateForOccurrence };

export async function settlePlannedOccurrence(
  session: AccountingWriteSession,
  workplaceId: WorkplaceId,
  plannedPaymentId: PlannedPaymentId,
  occurrenceDate: number,
  action: PlannedOccurrenceAction,
  fxQuote?: PlannedPaymentFxQuote,
): Promise<PlannedOccurrenceSettlement> {
  const payment = await requirePlannedPayment(workplaceId, plannedPaymentId);
  if (action.kind === 'generate' || payment.status === PlannedPaymentStatus.PAUSED) {
    assertActive(payment);
  }
  if (action.kind === 'autoPostDue' && payment.status === PlannedPaymentStatus.PAUSED) {
    throw new Error(`Planned payment ${payment.id} is paused`);
  }
  const day = occurrenceDay(occurrenceDate);
  if (
    action.kind === 'generate' &&
    normalizeToStartOfDay(payment.nextOccurrence) !== day.dayStart
  ) {
    throw new Error('Planned payment changed while its occurrence was being processed');
  }

  const occurrence = await journalPlannedQueries.findOccurrenceJournals(
    workplaceId,
    payment.id,
    day.dayStart,
    day.dayEnd,
  );
  const transition = resolveOccurrenceTransition(action, occurrence);
  if (transition.kind === 'autoPostNoop') {
    return { journal: null, nextOccurrence: payment.nextOccurrence, completed: false };
  }
  const correlationId = generator();
  const applied = await applyOccurrenceAction(
    session,
    payment,
    day,
    transition,
    correlationId,
    fxQuote,
  );
  if (applied.attachCandidate) {
    return {
      journal: null,
      nextOccurrence: payment.nextOccurrence,
      completed: false,
      attachCandidate: applied.attachCandidate,
    };
  }
  // An automatic request that did not post or attach cannot consume the cursor.
  if (action.kind === 'autoPostDue' && !applied.journal)
    return { journal: null, nextOccurrence: payment.nextOccurrence, completed: false };
  const advanced = await advanceSchedule(session, payment, day.dayStart, correlationId);
  const journalId = applied.journal?.journal.id ?? applied.skippedJournalIds?.[0];
  const journalIds = [
    journalId,
    applied.retiredPlannedJournalId,
    ...(applied.skippedJournalIds ?? []),
  ];
  stageSyncGroup(session, {
    workplaceId,
    roots: [
      key('planned_payment', payment.id),
      ...journalIds.flatMap(id => (id ? [key('journal', id)] : [])),
    ],
    occurrenceClaims: [
      journalId
        ? {
            kind: 'journal',
            plannedPaymentId: payment.id,
            occurrenceDayMs: day.dayStart,
            journalId,
            advanceCursor: true,
          }
        : { kind: 'no_destination', plannedPaymentId: payment.id, occurrenceDayMs: day.dayStart },
    ],
  });
  return {
    journal: applied.journal,
    ...advanced,
  };
}
