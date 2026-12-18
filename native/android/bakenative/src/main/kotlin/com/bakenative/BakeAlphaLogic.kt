package com.bakenative

/**
 * Pure alpha compositing mode and state-transition logic for [BakeView].
 *
 * Android's hardware `RenderNode.setAlpha` creates an implicit offscreen layer clipped strictly
 * to the view's own bounds, which would clip overflowing children and paint-effects outsets.
 * [BakeView] therefore handles translucent alpha (`1..254`) via an expanded `saveLayerAlpha`
 * (`GROUP_LAYER`) when `overflowClip` is false or an `effectsOverlay` is active, and delegates
 * opaque (`255`), invisible (`0`), and clipped translucent views to `RenderNode` (`RENDER_NODE`).
 *
 * Crucially, Android's `View.setAlphaNoInvalidation` and `View.setTransitionAlpha` only invoke
 * `onSetAlpha` while the effective alpha is strictly below `1.0f`, so returning to `1.0f` requires
 * an explicit post-alpha sync ([resolvePostAlphaSync]) to reset `groupAlpha` back to `255`.
 */
internal enum class BakeAlphaMode {
    RENDER_NODE,
    GROUP_LAYER,
}

internal data class BakeAlphaDecision(
    val mode: BakeAlphaMode,
    val nextGroupAlpha: Int,
    val handledByView: Boolean,
    val needsInvalidation: Boolean,
)

internal object BakeAlphaLogic {
    fun clampOpacity(opacity: Float): Float =
        if (opacity.isFinite()) opacity.coerceIn(0f, 1f) else 1f

    fun resolveOnSetAlpha(
        alphaByte: Int,
        currentGroupAlpha: Int,
        overflowClip: Boolean,
        hasActiveEffectsOverlay: Boolean,
    ): BakeAlphaDecision {
        val clamped = alphaByte.coerceIn(0, 255)
        if (clamped >= 255 || clamped == 0 || (overflowClip && !hasActiveEffectsOverlay)) {
            return BakeAlphaDecision(
                mode = BakeAlphaMode.RENDER_NODE,
                nextGroupAlpha = 255,
                handledByView = false,
                needsInvalidation = currentGroupAlpha != 255,
            )
        }
        return BakeAlphaDecision(
            mode = BakeAlphaMode.GROUP_LAYER,
            nextGroupAlpha = clamped,
            handledByView = true,
            needsInvalidation = currentGroupAlpha != clamped,
        )
    }

    fun resolvePostAlphaSync(
        viewAlpha: Float,
        transitionAlpha: Float,
        currentGroupAlpha: Int,
        overflowClip: Boolean,
        hasActiveEffectsOverlay: Boolean,
    ): BakeAlphaDecision? {
        val effective = clampOpacity(viewAlpha) * clampOpacity(transitionAlpha)
        if (effective >= 1f || effective <= 0f) {
            return if (currentGroupAlpha != 255) {
                BakeAlphaDecision(
                    mode = BakeAlphaMode.RENDER_NODE,
                    nextGroupAlpha = 255,
                    handledByView = false,
                    needsInvalidation = true,
                )
            } else {
                null
            }
        }
        val expectedByte = (effective * 255f).toInt().coerceIn(0, 255)
        val decision = resolveOnSetAlpha(
            alphaByte = expectedByte,
            currentGroupAlpha = currentGroupAlpha,
            overflowClip = overflowClip,
            hasActiveEffectsOverlay = hasActiveEffectsOverlay,
        )
        return decision.takeIf { it.needsInvalidation }
    }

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
