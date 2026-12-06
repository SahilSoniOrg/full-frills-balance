import { Model } from '@nozbe/watermelondb';

let beforeImages: WeakMap<Model, Model> | undefined;

export function captureSyncBeforeImages<T>(prepare: (images: WeakMap<Model, Model>) => T): T {
  const previous = beforeImages;
  const images = new WeakMap<Model, Model>();
  beforeImages = images;
  try {
    return prepare(images);
  } finally {
    beforeImages = previous;
  }
}

export default class SyncTrackedModel extends Model {
  private rememberBeforeImage(): void {
    if (!beforeImages || this._preparedState || beforeImages.has(this)) return;
    const before: Model = Object.create(Object.getPrototypeOf(this));
    before.collection = this.collection;
    before._raw = { ...this._raw };
    beforeImages.set(this, before);
  }

  override prepareUpdate(update?: (row: this) => void): this {
    this.rememberBeforeImage();
    return super.prepareUpdate(update);
  }

  override prepareDestroyPermanently(): this {
    this.rememberBeforeImage();
    return super.prepareDestroyPermanently();
  }

  override prepareMarkAsDeleted(): this {
    this.rememberBeforeImage();
    return super.prepareMarkAsDeleted();
  }
}
