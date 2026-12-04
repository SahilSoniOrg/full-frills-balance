import BaseScopedModel from '@/src/data/models/BaseScopedModel';
import { date, field, readonly } from '@nozbe/watermelondb/decorators';

export default class WorkplaceSettings extends BaseScopedModel {
  static table = 'workplace_settings';

  @field('settings_json') settingsJson!: string;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
