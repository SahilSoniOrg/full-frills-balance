import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';
import type { WorkplaceId } from '@/src/types/ids';

export default class SyncConflict extends Model {
  static table = 'sync_conflicts';

  @field('workplace_id') workplaceId!: WorkplaceId;
  @field('action_id') actionId!: string;
  @field('record_key') recordKey!: string;
  @field('status') status!: string;
  @field('conflict_reason') conflictReason!: string;
  @field('accepted_revision') acceptedRevision!: number;
  @field('replacement_action_id') replacementActionId?: string;
  @field('replacement_accepted_seq') replacementAcceptedSeq?: number;
  @field('accepted_seq') acceptedSeq!: number;
  @field('accepted_deleted') acceptedDeleted!: boolean;
  @field('accepted_payload_json') acceptedPayloadJson?: string;
  @field('proposed_base_revision') proposedBaseRevision?: number;
  @field('proposed_payload_json') proposedPayloadJson?: string;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
