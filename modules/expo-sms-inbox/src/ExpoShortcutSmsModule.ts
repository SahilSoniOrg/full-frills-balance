import { NativeModule, requireOptionalNativeModule } from 'expo';
import type { SmsMessage } from './ExpoSmsInbox.types';

declare class ExpoShortcutSmsModule extends NativeModule<{
  onImportRequested: (event: { requestId: string }) => void;
}> {
  getPending(): Promise<SmsMessage[]>;
  acknowledge(id: string): Promise<void>;
  getStatus(): Promise<{ firstReceivedAt: number | null; captureEnabled?: boolean }>;
  setCaptureEnabled(enabled: boolean): Promise<void>;
  finishImportRequest?(id: string): Promise<void>;
  stageReset(): Promise<void>;
  hasStagedReset(): Promise<boolean>;
  finishReset(committed: boolean): Promise<void>;
  purgeRetired(): Promise<void>;
}

export default requireOptionalNativeModule<ExpoShortcutSmsModule>('ExpoShortcutSms');
