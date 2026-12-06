import { Model } from '@nozbe/watermelondb';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';
import type { WorkplaceId } from '@/src/types/ids';

export default class SyncEntityRevision extends Model {
  static table = 'sync_entity_revisions';

  @field('workplace_id') workplaceId!: WorkplaceId;
  @field('aggregate_key') aggregateKey!: string;
  @field('revision') revision!: number;
  @field('server_seq') serverSeq?: number;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
