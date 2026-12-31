import type { SupabaseClient } from '@supabase/supabase-js';
import { database } from '@/src/data/database/Database';
import { flushDatabasePersistence } from '@/src/data/database/DatabaseUtils';
import { syncConflictRepository } from '@/src/data/repositories/SyncConflictRepository';
import {
  syncOutboxRepository,
  unappliedStatuses,
} from '@/src/data/repositories/SyncOutboxRepository';
import { workplaceSyncStateRepository } from '@/src/data/repositories/WorkplaceSyncStateRepository';
import type { SyncRecordKey } from '@/src/domain/sync/keys';
import { decodeSyncRecord, type SyncRecord } from '@/src/domain/sync/recordCodec';
import { throwSyncRpcError, type DeviceEnrollment } from './contracts';
import { applySyncWorkplaceLocalEffects } from './syncWorkplaceLocalEffects';

const reviews = new Map<string, Promise<void>>();

// Account discovery, foreground checks and automatic sync can enroll concurrently.
export function prepareReturningDevice(
  client: SupabaseClient,
  enrollment: DeviceEnrollment,
  isCurrent: () => boolean,
) {
  const existing = reviews.get(enrollment.deviceId);
  if (existing) return existing;
  const review = stageChanges(client, enrollment, isCurrent).finally(() =>
    reviews.delete(enrollment.deviceId),
  );
  reviews.set(enrollment.deviceId, review);
  return review;
}

async function stageChanges(
  client: SupabaseClient,
  enrollment: DeviceEnrollment,
  isCurrent: () => boolean,
) {
  const states = await workplaceSyncStateRepository.listSyncedStates();
  const origin = { p_origin_device_id: enrollment.deviceId };
  let staged = false;
  for (const state of states) {
    if (!state.cloudWorkplaceId || state.cloudAccountUserId !== enrollment.userId) continue;
    const actions = await syncOutboxRepository.listActions(state.workplaceId, {
      statuses: unappliedStatuses,
    });
    if (!actions.length) continue;
    const keys = [
      ...new Set(actions.flatMap(action => action.writes.map(write => write.recordKey))),
    ];
    const accepted = new Map<SyncRecordKey, SyncRecord | null>();
    for (let offset = 0; offset < keys.length; offset += 100) {
      const batch = keys.slice(offset, offset + 100);
      const { data, error } = await client.rpc('device_review_records', {
        ...origin,
        p_workplace_id: state.cloudWorkplaceId,
        p_keys: batch,
      });
      if (error) throwSyncRpcError(error);
      for (const key of batch) {
        const record = data?.[key] === null ? null : decodeSyncRecord(data?.[key]);
        if (record && record.recordKey !== key) throw new Error('Unexpected review record');
        accepted.set(key, record);
      }
    }
    const updatedSettings = await syncConflictRepository.stageReturningDevice(
      state.workplaceId,
      state.cloudWorkplaceId,
      enrollment.userId,
      accepted,
      isCurrent,
    );
    staged = true;
    applySyncWorkplaceLocalEffects(state.workplaceId, {
      updatedSettings,
      clearCaches: true,
      flushRebuilds: true,
      logLabel: 'Device review',
    });
  }
  // Nothing is cached until every linked Space has committed and flushed durably.
  // Failed or interrupted runs leave the server gate closed and can be replayed.
  if (!isCurrent()) throw new Error('Account changed during device review');
  if (staged) {
    await flushDatabasePersistence(database);
    if (!isCurrent()) throw new Error('Account changed during device review');
  }
  const { data, error } = await client.rpc('finish_device_review', origin);
  if (error) throwSyncRpcError(error);
  if (data !== enrollment.deviceId) throw new Error('Unexpected review confirmation');
}
