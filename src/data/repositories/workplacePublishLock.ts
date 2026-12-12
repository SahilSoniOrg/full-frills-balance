import type { WorkplaceId } from '@/src/types/ids';

const inFlightPublishes = new Map<WorkplaceId, number>();

export function beginWorkplacePublish(id: WorkplaceId): () => void {
  inFlightPublishes.set(id, (inFlightPublishes.get(id) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (inFlightPublishes.get(id) ?? 1) - 1;
    if (remaining > 0) inFlightPublishes.set(id, remaining);
    else inFlightPublishes.delete(id);
  };
}

export function isWorkplacePublishInFlight(id: WorkplaceId): boolean {
  return inFlightPublishes.has(id);
}
