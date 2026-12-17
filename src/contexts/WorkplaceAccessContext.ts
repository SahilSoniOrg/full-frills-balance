import { createContext, useContext } from 'react';
import type { WorkplaceId } from '@/src/types/ids';

export type WorkplaceAccess =
  'allowed' | 'checking' | 'owner_unknown' | 'signed_out' | 'account_mismatch' | 'account_error';

export const WorkplaceAccessContext = createContext<ReadonlyMap<WorkplaceId, WorkplaceAccess>>(
  new Map(),
);

export function useWorkplaceAccessMap(): ReadonlyMap<WorkplaceId, WorkplaceAccess> {
  return useContext(WorkplaceAccessContext);
}
