import { sha256Hex } from '@/src/domain/transaction-intelligence/smsFingerprintHash';
import {
  asJournalId,
  type JournalId,
  type PlannedPaymentId,
  type WorkplaceId,
} from '@/src/types/ids';

const OCCURRENCE_NAMESPACE = 'planned-occurrence-journal-v1';

export function plannedOccurrenceJournalId(
  workplaceId: WorkplaceId,
  plannedPaymentId: PlannedPaymentId,
  occurrenceDayMs: number,
): JournalId {
  const hex = sha256Hex(
    `${OCCURRENCE_NAMESPACE}:${workplaceId}:${plannedPaymentId}:${occurrenceDayMs}`,
  ).slice(0, 32);
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return asJournalId(
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20)}`,
  );
}
