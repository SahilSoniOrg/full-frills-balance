import type { WorkplaceId } from '@/src/types/ids';
import type { PlainWorkplace } from '@/src/types/plainDtos';

/** Cloud session state does not affect whether local books can mount. */
export function isReadyWorkplace(workplace: PlainWorkplace, workplaceId: WorkplaceId): boolean {
  return (
    workplace.id === workplaceId && !!workplaceId?.trim() && !!workplace.defaultCurrencyCode?.trim()
  );
}
