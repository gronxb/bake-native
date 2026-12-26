package com.bakenative

import android.content.res.Configuration
import android.graphics.Color

/**
 * What the core heard last of the color scheme and the text size. Both come from the context of the root, not from the
 * configuration that Android hands to `onConfigurationChanged`: that one is the activity's, and an app can give a root
 * its own, for example a dark card in a light app.
 */
internal class BakeRootEnvironment {
    var dark = false
    var fontScale = 1f
    var media = -1
    val motion = BakeMotionWatch()
}

private fun BakeNativeRootView.isNight(): Boolean =
    (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

private fun BakeNativeRootView.fontScaleNow(): Float =
    fontScaleOverride?.takeIf { it.isFinite() && it > 0f } ?: context.resources.configuration.fontScale

internal fun BakeNativeRootView.syncEnvironmentFromContext(): Boolean {
    host.measurer.useLanguagesOf(context)
    environment.dark = isNight()
    environment.fontScale = fontScaleNow()
    val h = nativeHandle
    if (h == 0L) return false
    // All of them: the core measures the text again when this value changes.
    val languages = context.resources.configuration.locales.toLanguageTags().ifEmpty { "en-US" }
    nativeSetEnvironment(h, environment.dark, density, locale.rtl, languages)
    environment.media = deviceMediaNow(context)
    nativeSetDeviceMedia(h, environment.media)
    return withDeferredListSync { nativeSetFontScale(h, environment.fontScale) }
}

/** The activity changed. */
internal fun BakeNativeRootView.followConfiguration() {
    if (lastSyncedPageBg == 0) setBackgroundColor(if (isNight()) Color.BLACK else Color.WHITE)
    syncEnvironmentFromContext()
    commitOpenDocument()
}

/** Before it was in the window the root heard of no change. Its texts look for themselves. */
internal fun BakeNativeRootView.catchUpWithConfiguration() {
    val languages = host.measurer.useLanguagesOf(context)
    if (languages || environment.dark != isNight() || environment.fontScale != fontScaleNow() ||
        environment.media != deviceMediaNow(context)
    ) followConfiguration()
}
