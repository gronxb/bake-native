package com.bakenative.newer

import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import androidx.annotation.RequiresApi
import androidx.core.view.OneShotPreDrawListener
import com.bakenative.BakeNativeRootView
import com.bakenative.computeImeAnimationProgress
import com.bakenative.computeImeOverlapPx
import com.bakenative.emitKeyboardEvent
import com.bakenative.imeOverlay

/** The keyboard's movement, from the insets animations of Android 11. */
@RequiresApi(30)
internal object ImeAnimation30 {
    /** Reports the keyboard animations that reach [view] as keyboard events of [root]. */
    @JvmStatic
    fun observe(view: View, root: BakeNativeRootView) = view.setWindowInsetsAnimationCallback(Reporter(root))

    @JvmStatic
    fun stop(view: View) = view.setWindowInsetsAnimationCallback(null)

    private class Reporter(private val root: BakeNativeRootView) :
        WindowInsetsAnimation.Callback(WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
        private var showing = false

        override fun onPrepare(animation: WindowInsetsAnimation) {
            if (isIme(animation)) root.imeState.imeInsetsGate.prepare(animation)
        }

        override fun onStart(
            animation: WindowInsetsAnimation,
            bounds: WindowInsetsAnimation.Bounds,
        ): WindowInsetsAnimation.Bounds {
            if (isIme(animation)) {
                val activeInsets = root.imeOverlay()?.rootWindowInsets ?: root.rootWindowInsets
                val endIme = activeInsets?.let { Insets30.imeBottom(it) } ?: bounds.upperBound.bottom
                // Insets already describe the end frame. A shorter keyboard is still visible,
                // even when adjustResize leaves no overlap with this view.
                showing = endIme > 0
                val targetOverlap = root.computeImeOverlapPx(overrideImePx = endIme)
                root.imeState.imeAnimTargetOverlapPx = targetOverlap
                if (!root.imeState.imeInsetsGate.start(animation, endIme)) return bounds
                root.emitKeyboardEvent(
                    state = if (showing) "willShow" else "willHide",
                    overlapPx = root.computeImeOverlapPx(),
                    targetOverlapPx = targetOverlap,
                    progress = if (showing) 0f else 1f,
                    durationMs = animation.durationMillis,
                    frameImePx = endIme,
                    explicitVisible = showing || root.imeBottomInsetPx > 0,
                )
            }
            return bounds
        }

        override fun onProgress(
            insets: WindowInsets,
            runningAnimations: MutableList<WindowInsetsAnimation>,
        ): WindowInsets {
            val imeAnim = runningAnimations.firstOrNull { root.imeState.imeInsetsGate.acceptsProgress(it) } ?: return insets
            root.imeBottomInsetPx = Insets30.imeBottom(insets)
            root.emitKeyboardEvent(
                state = "move",
                overlapPx = root.computeImeOverlapPx(),
                targetOverlapPx = root.imeState.imeAnimTargetOverlapPx,
                progress = computeImeAnimationProgress(imeAnim.interpolatedFraction, showing),
                durationMs = imeAnim.durationMillis,
            )
            return insets
        }

        override fun onEnd(animation: WindowInsetsAnimation) {
            if (!root.imeState.imeInsetsGate.awaitFinalLayout(animation)) return
            val surface = root.imeOverlay() ?: root
            OneShotPreDrawListener.add(surface, Settle(root, surface, animation))
            surface.invalidate()
        }

        private fun isIme(animation: WindowInsetsAnimation) = (animation.typeMask and WindowInsets.Type.ime()) != 0
    }

    /** A class of its own, not a lambda: see [Back33]. */
    private class Settle(
        private val root: BakeNativeRootView,
        private val surface: View,
        private val animation: Any,
    ) : Runnable {
        override fun run() {
            val endIme = surface.rootWindowInsets?.let { Insets30.imeBottom(it) } ?: root.imeBottomInsetPx
            if (!root.imeState.imeInsetsGate.end(animation, endIme)) return
            root.imeBottomInsetPx = endIme
            val overlap = root.computeImeOverlapPx()
            val open = overlap > 0 || endIme > 0
            root.imeState.imeAnimTargetOverlapPx = overlap
            root.emitKeyboardEvent(
                state = if (open) "didShow" else "didHide",
                overlapPx = overlap,
                targetOverlapPx = overlap,
                progress = if (open) 1f else 0f,
                durationMs = 0L,
            )
        }
    }
}
