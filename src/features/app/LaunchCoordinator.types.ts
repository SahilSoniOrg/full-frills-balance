import type { LaunchResolution, LaunchSetupDraft } from '@/src/services/launch/launchResolver';
import type { WorkplaceAccess } from './workplaceAccess';
import type { WorkplaceId } from '@/src/types/ids';
import type { PlainWorkplace } from '@/src/types/plainDtos';

export type LaunchCoordinatorState =
  | { kind: 'loading'; retry: () => void }
  | { kind: 'error'; error: Error; retry: () => void }
  | (Extract<LaunchResolution, { kind: 'setup' }> & { hasBlockingDraft?: boolean })
  | (Extract<LaunchResolution, { kind: 'picker' }> & {
      workplaces: PlainWorkplace[];
      access?: ReadonlyMap<WorkplaceId, WorkplaceAccess>;
      retryOwnership?: () => void;
      reconcileOwners?: () => Promise<number>;
    })
  | (Extract<LaunchResolution, { kind: 'open' }> & { workplace: PlainWorkplace });

export type { LaunchSetupDraft };
