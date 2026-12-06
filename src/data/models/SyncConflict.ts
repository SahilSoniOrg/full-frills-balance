import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';
import type { WorkplaceId } from '@/src/types/ids';

export default class SyncConflict extends Model {
  static table = 'sync_conflicts';

  @field('workplace_id') workplaceId!: WorkplaceId;
  @field('conflict_id') conflictId!: string;
  @field('action_id') actionId!: string;
  @field('aggregate_key') aggregateKey!: string;
  @field('entity_type') entityType!: string;
  @field('entity_id') entityId!: string;
  @field('status') status!: string;
  @field('conflict_reason') conflictReason!: string;
  @field('accepted_revision') acceptedRevision!: number;
  @field('observed_at_seq') observedAtSeq!: number;
  @field('replacement_action_id') replacementActionId?: string;
  @field('replacement_accepted_seq') replacementAcceptedSeq?: number;
  @field('accepted_seq') acceptedSeq!: number;
  @field('accepted_at') acceptedAt!: number;
  @field('accepted_by_device_id') acceptedByDeviceId?: string;
  @field('accepted_state_json') acceptedStateJson!: string;
  @field('proposed_base_revision') proposedBaseRevision?: number;
  @field('proposed_action_json') proposedActionJson!: string;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
