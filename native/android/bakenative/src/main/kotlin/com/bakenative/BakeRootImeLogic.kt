package com.bakenative

import java.util.Locale
import kotlin.math.roundToInt

internal const val KEYCODE_ESCAPE_PURE: Int = 111
internal const val KEY_ACTION_UP_PURE: Int = 1

/**
 * Decides when an IME insets change is itself a settled show or hide. Android hands the root view
 * the end-state insets of an animated IME change between the animation's onPrepare and onStart
 * (before the window re-lays out). Keep the phase open through the next layout after onEnd:
 * Android can end one animation before preparing its replacement in the same frame.
 */
internal class ImeInsetsGate {
    private var animation: Any? = null
    private var settledPx: Int? = 0
    private var started = false
    private var awaitingLayout = false
    val isAnimating get() = animation != null

    fun prepare(owner: Any = this) {
        animation = owner
        awaitingLayout = false
    }

    fun start(owner: Any, targetPx: Int): Boolean {
        if (animation !== owner || started || targetPx == settledPx) return false
        started = true
        return true
    }

    // A move without a matching start would synthesize a second phase in JS.
    fun acceptsProgress(owner: Any) = started && animation === owner && !awaitingLayout

    // Only a started phase needs a final measurement. A replacement inherits the
    // open phase, and the old owner's pending layout callback becomes a no-op.
    fun awaitFinalLayout(owner: Any): Boolean {
        if (animation !== owner || awaitingLayout) return false
        if (!started) {
            animation = null
            return false
        }
        awaitingLayout = true
        return true
    }

    fun end(owner: Any? = animation, currentPx: Int? = null): Boolean {
        if (animation !== owner) return false
        animation = null
        awaitingLayout = false
        // A cancelled prepare can deliver onEnd before onStart. Its transient
        // height is not a settled resize and must not synthesize a JS phase.
        if (owner != null && !started && currentPx != null) return false
        val report = started || currentPx != settledPx
        settledPx = currentPx
        started = false
        return report
    }

    fun reportsChange(previousPx: Int, currentPx: Int) =
        currentPx != previousPx && !isAnimating && currentPx != settledPx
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

/**
 * Identifies which Android window should receive the primary soft-keyboard hide request on Back.
 */
internal enum class BackImeTargetWindow {
    MODAL,
    SHEET,
    ROOT,
}

/**
 * Decides whether a soft keyboard (IME) is currently open for Back-press handling.
 *
 * On API 30+ when live `WindowInsets` are available and no IME animation is running, live window
 * insets are authoritative so a stale cached [imeBottomInsetPx] cannot permanently swallow Back
 * presses after the keyboard has already closed. Cached [imeBottomInsetPx] is used only when live
 * window insets are unavailable or an IME animation is in progress; [preApi30OverlapPx] is only
 * considered on API < 30 once it meets [preApi30MinImeHeightPx].
 */
internal fun isSoftKeyboardVisibleForBack(
    sdkInt: Int,
    imeBottomInsetPx: Int,
    imeAnimating: Boolean,
    hasLiveWindowInsets: Boolean,
    rootWindowImeInsetPx: Int,
    rootWindowImeVisible: Boolean,
    modalWindowImeInsetPx: Int,
    modalWindowImeVisible: Boolean,
    sheetWindowImeInsetPx: Int,
    sheetWindowImeVisible: Boolean,
    preApi30OverlapPx: Int = 0,
    preApi30MinImeHeightPx: Int = 0,
): Boolean {
    if (sdkInt >= 30) {
        val liveImeVisible =
            rootWindowImeInsetPx > 0 ||
                rootWindowImeVisible ||
                modalWindowImeInsetPx > 0 ||
                modalWindowImeVisible ||
                sheetWindowImeInsetPx > 0 ||
                sheetWindowImeVisible
        if (liveImeVisible) return true
        if (hasLiveWindowInsets && !imeAnimating) return false
        return imeBottomInsetPx > 0
    }
    if (imeBottomInsetPx > 0) return true
    return preApi30OverlapPx > 0 && preApi30OverlapPx >= preApi30MinImeHeightPx
}

/**
 * Picks which window should receive the primary `hideSoftInputFromWindow` token on Back press.
 *
 * 1. Prefer the window whose live `WindowInsets` actually report an open IME (modal -> sheet -> root).
 * 2. When live window IME insets are unavailable (API < 30 or null/zero insets during animation),
 *    prefer an active modal dialog, then an active sheet dialog, then the root view.
 */
internal fun selectBackImeTargetWindow(
    hasActiveModal: Boolean,
    hasActiveSheet: Boolean,
    rootWindowImeInsetPx: Int,
    rootWindowImeVisible: Boolean,
    modalWindowImeInsetPx: Int,
    modalWindowImeVisible: Boolean,
    sheetWindowImeInsetPx: Int,
    sheetWindowImeVisible: Boolean,
): BackImeTargetWindow {
    val modalLiveIme = hasActiveModal && (modalWindowImeInsetPx > 0 || modalWindowImeVisible)
    val sheetLiveIme = hasActiveSheet && (sheetWindowImeInsetPx > 0 || sheetWindowImeVisible)
    val rootLiveIme = rootWindowImeInsetPx > 0 || rootWindowImeVisible
    return when {
        modalLiveIme -> BackImeTargetWindow.MODAL
        sheetLiveIme -> BackImeTargetWindow.SHEET
        rootLiveIme -> BackImeTargetWindow.ROOT
        hasActiveModal -> BackImeTargetWindow.MODAL
        hasActiveSheet -> BackImeTargetWindow.SHEET
        else -> BackImeTargetWindow.ROOT
    }
}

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
