import { storage } from '@/src/data/storage/storage';
import type { WorkplaceId } from '@/src/types/ids';
import { generator } from '@/src/utils/idGenerator';

const PENDING_PUBLISH_KEY_PREFIX = 'cloud_sync_pending_publish_v1:';
const DISCLOSURE_ACCEPTED_KEY = 'cloud_sync_plaintext_disclosure_accepted_v1';

export interface PendingWorkplacePublishIntent {
  workplaceId: WorkplaceId;
  idempotencyKey: string;
  clientPublishedAt: number;
}

function keyFor(workplaceId: WorkplaceId): string {
  return `${PENDING_PUBLISH_KEY_PREFIX}${workplaceId}`;
}

export function getOrCreatePendingPublishIntent(
  workplaceId: WorkplaceId,
  nowMs = Date.now(),
): PendingWorkplacePublishIntent {
  const raw = storage.getString(keyFor(workplaceId));
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<PendingWorkplacePublishIntent>;
      if (
        parsed &&
        parsed.workplaceId === workplaceId &&
        typeof parsed.idempotencyKey === 'string' &&
        parsed.idempotencyKey.length > 0 &&
        typeof parsed.clientPublishedAt === 'number' &&
        Number.isSafeInteger(parsed.clientPublishedAt)
      ) {
        return {
          workplaceId,
          idempotencyKey: parsed.idempotencyKey,
          clientPublishedAt: parsed.clientPublishedAt,
        };
      }
    } catch {
      // Fall through and recreate.
    }
  }
  const intent: PendingWorkplacePublishIntent = {
    workplaceId,
    idempotencyKey: `pub-${generator()}`,
    clientPublishedAt: nowMs,
  };
  storage.set(keyFor(workplaceId), JSON.stringify(intent));
  return intent;
}

export function getPendingPublishIntent(
  workplaceId: WorkplaceId,
): PendingWorkplacePublishIntent | null {
  const raw = storage.getString(keyFor(workplaceId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingWorkplacePublishIntent>;
    if (
      parsed &&
      parsed.workplaceId === workplaceId &&
      typeof parsed.idempotencyKey === 'string' &&
      parsed.idempotencyKey.length > 0 &&
      typeof parsed.clientPublishedAt === 'number'
    ) {
      return {
        workplaceId,
        idempotencyKey: parsed.idempotencyKey,
        clientPublishedAt: parsed.clientPublishedAt,
      };
    }
  } catch {
    return null;
  }
  return null;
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
