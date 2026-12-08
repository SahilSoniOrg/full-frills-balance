import type { SupabaseClient } from '@supabase/supabase-js';
import { workplaceSnapshotRepository } from '@/src/data/repositories/WorkplaceSnapshotRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { WorkplaceId } from '@/src/types/ids';
import { CloudAuthService, cloudAuthService } from './CloudAuthService';
import { classifySyncRpcError, SyncContractValidationError } from './contracts';
import { getSupabaseClient } from './supabaseClient';

export function observeWorkplaceSyncState(workplaceId: WorkplaceId) {
  return workplaceSyncStateRepository.observeState(workplaceId);
}

export function listLocalWorkplacesWithSyncState() {
  return workplaceSnapshotRepository.listLocalWorkplacesWithSyncState();
}

export function resolveSyncClientAndAuth(
  providedClient?: SupabaseClient,
  providedAuth?: CloudAuthService,
): { readonly client: SupabaseClient; readonly auth: CloudAuthService } {
  return {
    get client() {
      return providedClient ?? getSupabaseClient();
    },
    auth:
      providedAuth ?? (providedClient ? new CloudAuthService(providedClient) : cloudAuthService),
  };
}

export async function invokeWorkplaceRpc<T>(
  client: SupabaseClient,
  functionName: string,
  args: Record<string, unknown>,
  parse: (data: unknown) => T,
  expected?: { workplaceId: WorkplaceId; mismatch: string },
): Promise<T> {
  const { data, error } = await client.rpc(functionName, args);
  if (error) throw classifySyncRpcError(error);
  const parsed = parse(data);
  if (
    expected &&
    parsed !== null &&
    typeof parsed === 'object' &&
    'workplaceId' in parsed &&
    parsed.workplaceId !== expected.workplaceId
  ) {
    throw new SyncContractValidationError(expected.mismatch);
  }
  return parsed;
}

interface SyncWorkloadAction {
  status: string;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
}

/** Shared pending-edit and failed-upload counts for sign-out and cloud deletion. */
export function summarizeSyncWorkload(actions: readonly SyncWorkloadAction[]): {
  pendingEditCount: number;
  signOutPendingEditCount: number;
  failedUploadCount: number;
} {
  let queuedEditCount = 0;
  let failedValidationCount = 0;
  let failedUploadCount = 0;
  for (const action of actions) {
    if (action.status === 'pending' || action.status === 'in_flight' || action.status === 'held') {
      queuedEditCount += 1;
    } else if (action.status === 'failed_validation') {
      failedValidationCount += 1;
    }
    if (
      action.status === 'failed_validation' ||
      (action.status === 'pending' && Boolean(action.lastErrorCode || action.lastErrorMessage))
    ) {
      failedUploadCount += 1;
    }
  }
  return {
    pendingEditCount: queuedEditCount + failedValidationCount,
    signOutPendingEditCount: queuedEditCount,
    failedUploadCount,
  };
}
