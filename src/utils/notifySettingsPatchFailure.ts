import { AppConfig } from '@/src/constants/app-config';
import { toast } from '@/src/services/feedback/alerts';

export function notifySettingsPatchFailure(label: string): void {
  toast.error(AppConfig.strings.settings.patchFailed(label));
}
