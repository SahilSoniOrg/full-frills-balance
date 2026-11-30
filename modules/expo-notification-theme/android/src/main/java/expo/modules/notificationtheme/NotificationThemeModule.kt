package expo.modules.notificationtheme

import android.content.Context
import android.graphics.Color
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

internal const val NOTIFICATION_THEME_PREFS = "expo_notification_theme"
internal const val KEY_ACCENT_COLOR = "accent_color"

class NotificationThemeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ExpoNotificationTheme")

    Function("setAccentColor") { color: String? ->
      val context = appContext.reactContext ?: return@Function
      val prefs = context.getSharedPreferences(NOTIFICATION_THEME_PREFS, Context.MODE_PRIVATE)
      val normalized = color?.trim()?.takeIf { it.isNotEmpty() }
      val isValid = normalized != null && runCatching { Color.parseColor(normalized) }.isSuccess
      prefs.edit().apply {
        if (isValid && normalized != null) {
          putString(KEY_ACCENT_COLOR, normalized)
        } else {
          remove(KEY_ACCENT_COLOR)
        }
      }.apply()
    }
  }
}
