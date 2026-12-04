import BaseScopedModel from '@/src/data/models/BaseScopedModel';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export default class WorkplaceSyncState extends BaseScopedModel {
  static table = 'workplace_sync_states';

  @field('cloud_workplace_id') cloudWorkplaceId?: string;
  @field('cloud_device_enrollment_id') cloudDeviceEnrollmentId?: string;
  @field('sync_mode') syncMode!: string;
  @field('contract_version') contractVersion?: string;
  @field('last_accepted_checkpoint') lastAcceptedCheckpoint!: number;
  @field('last_synced_at') lastSyncedAt?: number;
  @field('last_sync_error') lastSyncError?: string;
  @field('sync_paused_reason') syncPausedReason?: string;
  @field('cloud_deletion_requested_at') cloudDeletionRequestedAt?: number;
  @field('cloud_deletion_expires_at') cloudDeletionExpiresAt?: number;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
