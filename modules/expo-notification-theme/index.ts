import { NativeModule, requireOptionalNativeModule } from 'expo';

declare class ExpoNotificationThemeModule extends NativeModule {
  setAccentColor(color: string | null): void;
}

export default requireOptionalNativeModule<ExpoNotificationThemeModule>('ExpoNotificationTheme');
