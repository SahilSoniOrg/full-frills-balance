import BaseScopedModel from '@/src/data/models/BaseScopedModel';
import { field, date, readonly } from '@nozbe/watermelondb/decorators';

export default class SyncEntityRevision extends BaseScopedModel {
  static table = 'sync_entity_revisions';

  @field('aggregate_key') aggregateKey!: string;
  @field('entity_type') entityType!: string;
  @field('entity_id') entityId!: string;
  @field('revision') revision!: number;
  @field('server_seq') serverSeq?: number;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
