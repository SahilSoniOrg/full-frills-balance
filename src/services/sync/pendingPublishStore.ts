import { storage } from '@/src/data/storage/storage';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';

const PENDING_PUBLISH_KEY_PREFIX = 'cloud_sync_pending_publish:';
const DISCLOSURE_ACCEPTED_KEY = 'cloud_sync_plaintext_disclosure_accepted';

interface PendingPublishAttempt {
  attemptId: string;
  maxIncludedOutboxSeq: number;
}

interface PendingWorkplacePublishIntent {
  workplaceId: WorkplaceId;
  idempotencyKey: string;
  stagedAttempt: PendingPublishAttempt | null;
}

function keyFor(workplaceId: WorkplaceId): string {
  return `${PENDING_PUBLISH_KEY_PREFIX}${workplaceId}`;
}

export function getOrCreatePendingPublishIntent(
  workplaceId: WorkplaceId,
): PendingWorkplacePublishIntent {
  const raw = storage.getString(keyFor(workplaceId));
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<PendingWorkplacePublishIntent>;
      if (
        parsed &&
        parsed.workplaceId === workplaceId &&
        typeof parsed.idempotencyKey === 'string' &&
        parsed.idempotencyKey.length > 0
      ) {
        return {
          workplaceId,
          idempotencyKey: parsed.idempotencyKey,
          stagedAttempt:
            parsed.stagedAttempt &&
            typeof parsed.stagedAttempt.attemptId === 'string' &&
            Number.isSafeInteger(parsed.stagedAttempt.maxIncludedOutboxSeq) &&
            parsed.stagedAttempt.maxIncludedOutboxSeq >= 0
              ? parsed.stagedAttempt
              : null,
        };
      }
    } catch {
      // Fall through and recreate.
    }
  }
  const intent: PendingWorkplacePublishIntent = {
    workplaceId,
    idempotencyKey: `pub-${generator()}`,
    stagedAttempt: null,
  };
  storage.set(keyFor(workplaceId), JSON.stringify(intent));
  return intent;
}

export function recordStagedPublishAttempt(
  intent: PendingWorkplacePublishIntent,
  stagedAttempt: PendingPublishAttempt,
): void {
  storage.set(keyFor(intent.workplaceId), JSON.stringify({ ...intent, stagedAttempt }));
}

export function clearPendingPublishIntent(workplaceId: WorkplaceId): void {
  storage.remove(keyFor(workplaceId));
}

export function hasAcceptedPlaintextUploadDisclosure(): boolean {
  return storage.getBoolean(DISCLOSURE_ACCEPTED_KEY) === true;
}

export function recordPlaintextUploadDisclosureAccepted(): void {
  storage.set(DISCLOSURE_ACCEPTED_KEY, true);
}

export function clearPlaintextUploadDisclosureAccepted(): void {
  storage.remove(DISCLOSURE_ACCEPTED_KEY);
}
