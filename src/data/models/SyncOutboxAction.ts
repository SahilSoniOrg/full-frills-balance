import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';
import type { WorkplaceId } from '@/src/types/ids';

export default class SyncOutboxAction extends Model {
  static table = 'sync_outbox_actions';

  @field('workplace_id') workplaceId!: WorkplaceId;
  @field('action_id') actionId!: string;
  @field('sequence_num') sequenceNum!: number;
  @field('status') status!: string;
  @field('primary_aggregate_key') primaryAggregateKey!: string;
  @field('aggregate_keys_json') aggregateKeysJson!: string;
  @field('base_revisions_json') baseRevisionsJson!: string;
  @field('dependencies_json') dependenciesJson!: string;
  @field('bundle_json') bundleJson!: string;
  @field('before_images_json') beforeImagesJson!: string;
  @field('occurrence_claims_json') occurrenceClaimsJson?: string;
  @field('audit_events_json') auditEventsJson!: string;
  @field('client_edited_at') clientEditedAt!: number;
  @field('attempt_count') attemptCount!: number;
  @field('last_attempt_at') lastAttemptAt?: number;
  @field('next_retry_at') nextRetryAt?: number;
  @field('last_error_code') lastErrorCode?: string;
  @field('last_error_message') lastErrorMessage?: string;
  @field('server_seq') serverSeq?: number;
  @field('server_accepted_at') serverAcceptedAt?: number;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
