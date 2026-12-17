package com.bakenative

import java.util.Locale
import kotlin.math.roundToInt

internal const val KEYCODE_ESCAPE_PURE: Int = 111
internal const val KEY_ACTION_UP_PURE: Int = 1

/**
 * Decides when an IME insets change is itself a settled show or hide. Android hands the root view
 * the end-state insets of an animated IME change between the animation's onPrepare and onStart
 * (before the window re-lays out), so from onPrepare to onEnd the animation reports the change:
 * willShow/willHide on start and didShow/didHide on end, once each.
 */
internal class ImeInsetsGate {
    private var animating = false

    fun prepare() {
        animating = true
    }

    fun end() {
        animating = false
    }

    fun reportsChange(previousPx: Int, currentPx: Int): Boolean = currentPx != previousPx && !animating
}

/**
 * Decides whether an unhandled Escape key should hide the soft keyboard.
 * Gboard's QWERTY layout dismisses itself on Escape, while numeric/phone layouts let Escape fall
 * through to the focused EditText; handling the unhandled key-up keeps Escape dismissal
 * consistent across input modes without stealing keys from the IME or JS handlers.
 */
internal fun shouldDismissSoftKeyboardOnEscape(
    keyCode: Int,
    action: Int,
    isCanceled: Boolean,
    hasFocusedEditText: Boolean,
    imeVisible: Boolean,
): Boolean =
    keyCode == KEYCODE_ESCAPE_PURE &&
        action == KEY_ACTION_UP_PURE &&
        !isCanceled &&
        hasFocusedEditText &&
        imeVisible

internal fun computeImeKeyboardAvoidance(
    rootHeightPx: Int,
    effBottomInsetPx: Int,
    imeOverlapPx: Int,
    focusedBottomUntranslatedPx: Float,
    availScrollPx: Int,
    marginPx: Float,
): Pair<Int, Float> {
    if (imeOverlapPx <= 0 || rootHeightPx <= 0) return 0 to 0f
    val visibleBottomPx = (rootHeightPx - effBottomInsetPx - imeOverlapPx).toFloat()
    val targetBottomPx = (visibleBottomPx - marginPx).coerceAtLeast(0f)
    var neededShift = focusedBottomUntranslatedPx - targetBottomPx
    if (neededShift <= 0f) return 0 to 0f
    var scrollBy = 0
    if (availScrollPx > 0) {
        scrollBy = minOf(neededShift.roundToInt(), availScrollPx)
        neededShift -= scrollBy.toFloat()
    }
    val panPx = if (neededShift > 0f) -neededShift.coerceAtMost(imeOverlapPx.toFloat()) else 0f
    return scrollBy to panPx
}

internal fun normalizeKeyboardAvoidanceMode(rawArg: Any?): String {
    val nextMode = rawArg?.toString()?.lowercase(Locale.US) ?: "auto"
    return if (nextMode == "manual") "manual" else "auto"
}

internal fun computeKeyboardHeightDpRounded(overlapPx: Int, density: Float): Double {
    if (density <= 0f) return 0.0
    val hDp = (overlapPx.toFloat() / density).toDouble()
    return Math.round(hDp * 100.0) / 100.0
}

internal fun computeImeAnimationProgress(rawInterpolatedFraction: Float, showing: Boolean): Float {
    val raw = rawInterpolatedFraction.coerceIn(0f, 1f)
    return if (showing) raw else (1f - raw)
}

internal fun buildKeyboardEventPayload(
    state: String,
    overlapPx: Int,
    targetOverlapPx: Int,
    imeBottomInsetPx: Int,
    windowSafeBottomPx: Int,
    ignoresSafeArea: Boolean,
    density: Float,
    progress: Float? = null,
    durationMs: Long = 0L,
): LinkedHashMap<String, Any?> {
    val hDp = (overlapPx.coerceAtLeast(0).toFloat() / density).toDouble()
    val targetDp = (targetOverlapPx.coerceAtLeast(0).toFloat() / density).toDouble()
    val bottomInsetDp = if (ignoresSafeArea) (windowSafeBottomPx.toFloat() / density).toDouble() else 0.0
    val computedProgress = progress ?: when {
        state == "didShow" || (state == "willShow" && durationMs <= 0L) -> if (targetDp > 0.0) 1.0f else 0.0f
        state == "didHide" || (state == "willHide" && durationMs <= 0L) -> 0.0f
        targetDp > 0.0 -> (hDp / targetDp).toFloat().coerceIn(0f, 1f)
        else -> if (hDp > 0.0) 1.0f else 0.0f
    }
    return linkedMapOf(
        "state" to state,
        "height" to (Math.round(hDp * 100.0) / 100.0),
        "targetHeight" to (Math.round(targetDp * 100.0) / 100.0),
        "bottomInset" to (Math.round(bottomInsetDp * 100.0) / 100.0),
        "progress" to (Math.round(computedProgress * 1000.0) / 1000.0),
        "duration" to durationMs.toDouble(),
        "visible" to (overlapPx > 0 || imeBottomInsetPx > 0 || (state == "willShow" && targetOverlapPx > 0)),
    )
}

internal class KeyboardEventDeduplicator {
    private var lastPayload: Map<String, Any?>? = null

    fun shouldEmit(state: String, payload: Map<String, Any?>): Boolean {
        if (state == "move" && payload == lastPayload) return false
        lastPayload = payload
        return true
    }

    fun reset() {
        lastPayload = null
    }
}
