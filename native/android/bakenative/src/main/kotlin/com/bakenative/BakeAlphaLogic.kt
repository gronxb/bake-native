package com.bakenative

/**
 * Who blends a translucent [BakeView] with what is behind it: the view itself, or Android.
 *
 * Android's hardware `RenderNode.setAlpha` creates an implicit offscreen layer clipped strictly
 * to the view's own bounds, which would clip overflowing children and paint-effects outsets.
 * [BakeView] therefore handles translucent alpha (`1..254`) via an expanded `saveLayerAlpha`
 * when `overflowClip` is false or an `effectsOverlay` is active, and delegates opaque (`255`),
 * invisible (`0`), and clipped translucent views to `RenderNode`.
 *
 * Crucially, Android's `View.setAlphaNoInvalidation` and `View.setTransitionAlpha` only invoke
 * `onSetAlpha` while the effective alpha is strictly below `1.0f`, so returning to `1.0f` requires
 * an explicit sync with [effectiveAlphaByte] after each change to reset `groupAlpha` back to [OPAQUE].
 *
 * An opacity animation asks this in each frame, so the answers are plain numbers and allocate nothing.
 */
internal object BakeAlphaLogic {
    /** The `groupAlpha` of a view that leaves its alpha to Android. */
    const val OPAQUE = 255

    fun clampOpacity(opacity: Float): Float =
        if (opacity.isFinite()) opacity.coerceIn(0f, 1f) else 1f

    /** The alpha the view blends its group with, or [OPAQUE] when Android handles [alphaByte]. */
    fun nextGroupAlpha(alphaByte: Int, overflowClip: Boolean, hasActiveEffectsOverlay: Boolean): Int =
        if (alphaByte in 1 until OPAQUE && (!overflowClip || hasActiveEffectsOverlay)) alphaByte else OPAQUE

    fun effectiveAlphaByte(viewAlpha: Float, transitionAlpha: Float): Int =
        (clampOpacity(viewAlpha) * clampOpacity(transitionAlpha) * 255f).toInt()

    fun needsAlphaModeResync(
        prevOverflowClip: Boolean,
        nextOverflowClip: Boolean,
        prevHasEffects: Boolean,
        nextHasEffects: Boolean,
        currentAlpha: Float,
    ): Boolean {
        val clamped = clampOpacity(currentAlpha)
        return (prevOverflowClip != nextOverflowClip || prevHasEffects != nextHasEffects) &&
            clamped > 0f &&
            clamped < 1f
    }
}
