import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkplaceId } from '@/src/types/ids';
import {
  classifySyncRpcError,
  parseWorkplaceLifecycleStatusResponse,
  SyncContractValidationError,
  type DeviceEnrollmentId,
  type WorkplaceLifecycleStatusResponse,
} from './contracts';

export async function fetchWorkplaceLifecycleStatus(
  client: SupabaseClient,
  workplaceId: WorkplaceId,
  deviceId: DeviceEnrollmentId,
): Promise<WorkplaceLifecycleStatusResponse> {
  const { data, error } = await client.rpc('get_workplace_lifecycle_status', {
    p_workplace_id: workplaceId,
    p_origin_device_id: deviceId,
  });
  if (error) throw classifySyncRpcError(error);
  const parsed = parseWorkplaceLifecycleStatusResponse(data);
  if (parsed.workplaceId !== workplaceId) {
    throw new SyncContractValidationError(
      'Server returned mismatched workplaceId on lifecycle status',
    );
  }
  return parsed;
}