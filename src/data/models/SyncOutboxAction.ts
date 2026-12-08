import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';
import type { WorkplaceId } from '@/src/types/ids';

export default class SyncOutboxAction extends Model {
  static table = 'sync_outbox_actions';

  @field('workplace_id') workplaceId!: WorkplaceId;
  @field('sequence_num') sequenceNum!: number;
  @field('status') status!: string;
  @field('action_payload_json') actionPayloadJson!: string;
  @field('audit_events_json') auditEventsJson!: string;
  @field('client_edited_at') clientEditedAt!: number;
  @field('attempt_count') attemptCount!: number;
  @field('next_retry_at') nextRetryAt?: number;
  @field('last_error_code') lastErrorCode?: string;
  @field('last_error_message') lastErrorMessage?: string;
  @field('server_seq') serverSeq?: number;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;

  get actionId(): string {
    return this.id.slice(this.workplaceId.length + 1);
  }
}
