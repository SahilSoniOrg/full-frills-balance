import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';
import type { WorkplaceId } from '@/src/types/ids';

export default class WorkplaceSyncState extends Model {
  static table = 'workplace_sync_states';

  @field('workplace_id') workplaceId!: WorkplaceId;
  @field('cloud_workplace_id') cloudWorkplaceId?: string;
  @field('cloud_account_user_id') cloudAccountUserId?: string;
  @field('sync_mode') syncMode!: string;
  @field('last_accepted_checkpoint') lastAcceptedCheckpoint!: number;
  @field('last_synced_at') lastSyncedAt?: number;
  @field('last_sync_error') lastSyncError?: string;
  @field('sync_paused_reason') syncPausedReason?: string;
  @field('cloud_deletion_expires_at') cloudDeletionExpiresAt?: number;
  @field('pending_publish_id') pendingPublishId?: string;
  @field('pending_publish_snapshot_json') pendingPublishSnapshotJson?: string;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
