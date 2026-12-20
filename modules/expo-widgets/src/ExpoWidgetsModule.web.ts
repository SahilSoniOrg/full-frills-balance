import type { WidgetDataSnapshot } from './ExpoWidgets.types';

const webWidgetsModule = {
  async syncWidgetData(_snapshot: WidgetDataSnapshot): Promise<void> {},
  async clearWidgetData(): Promise<void> {},
  async clearWidgetWorkplaceData(
    _workplaceId: string,
    _activeWorkplaceId?: string,
  ): Promise<void> {},
};

export default webWidgetsModule;
