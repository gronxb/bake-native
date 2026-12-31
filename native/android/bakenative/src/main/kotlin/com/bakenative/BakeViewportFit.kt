package com.bakenative

import org.json.JSONObject

/**
 * `viewport-fit` (CSS Round Display) of the app's own page, as manifest.json has it: what a loaded
 * bundle makes of [BakeNativeRootView.ignoresSafeArea], or null when the bundle does not decide. Then
 * the value is the host's own, or the root is not the app's page but a part of another app.
 */
internal fun viewportFitIgnoresSafeArea(manifestJson: String?, isAppRoot: Boolean, setByHost: Boolean): Boolean? {
    if (!isAppRoot || setByHost) return null
    // Most manifests have no such key, and then nothing is parsed.
    if (manifestJson == null || "\"viewportFit\"" !in manifestJson) return false
    return runCatching { JSONObject(manifestJson).opt("viewportFit") == "cover" }.getOrDefault(false)
}

/** The app's `viewportFit`, for a root whose host said nothing itself. */
internal fun BakeNativeRootView.applyViewportFit(manifestJson: String?) {
    val covers = viewportFitIgnoresSafeArea(manifestJson, isAppRoot, hasExplicitIgnoresSafeArea) ?: return
    ignoresSafeArea = covers
    hasExplicitIgnoresSafeArea = false
}
