package com.bakenative

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.animation.PathInterpolator
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Test build only, for tools/android-ime-probe/film.sh: the same clock as the probe keyboard's lines. */
internal fun logImeTime(what: String) {
    android.util.Log.i("ImeTimes", "$what ${System.nanoTime() / 1000}")
}

/** Where the keyboard is said to be on its way to another height. A new aim starts from there, so nothing jumps. */
internal class ImeGlide {
    var overlapPx = 0
        private set
    var progress = 0f
        private set
    var targetPx = 0
        private set
    private var fromPx = 0
    private var fromProgress = 0f
    private var targetProgress = 0f

    fun aim(targetPx: Int, open: Boolean) {
        fromPx = overlapPx
        fromProgress = progress
        this.targetPx = targetPx
        targetProgress = if (open) 1f else 0f
    }

    /** [fraction] of the way, already eased. A curve that goes past its end stops there. */
    fun at(fraction: Float) {
        val eased = min(1f, max(0f, fraction))
        overlapPx = fromPx + ((targetPx - fromPx) * eased).roundToInt()
        progress = fromProgress + (targetProgress - fromProgress) * eased
    }

    fun settle(targetPx: Int, open: Boolean) {
        aim(targetPx, open)
        at(1f)
    }
}

/**
 * The keyboard's movement below API 30, where the system tells only the final height. It has the time and the
 * curves of WindowInsetsAnimationCompat in AndroidX, and reports the same phases as [com.bakenative.newer.ImeAnimation30].
 * It does not follow the keyboard's own frames.
 * Unlike AndroidX, a change on the way cancels the running movement and starts from where that one is. AndroidX
 * starts from the last final height and lets the first animator run on, so its values can jump.
 */
internal class BakeImeMotion(private val root: BakeNativeRootView) :
    AnimatorListenerAdapter(), ValueAnimator.AnimatorUpdateListener {
    private val glide = ImeGlide()
    private val animator = ValueAnimator.ofFloat(0f, 1f).setDuration(DURATION_MS)
    private var open = false
    private var hasMoved = false

    var isRunning = false
        private set

    init {
        animator.addUpdateListener(this)
        animator.addListener(this)
    }

    fun start(targetPx: Int, open: Boolean) {
        stop()
        this.open = open
        glide.aim(targetPx, open)
        report(if (open) "willShow" else "willHide", DURATION_MS)
        isRunning = true
        hasMoved = false
        animator.interpolator = if (open) SHOW else HIDE
        animator.start()
    }

    /** At once: the user has turned animations off, or the page did not see the keyboard move. */
    fun settle(targetPx: Int, open: Boolean) {
        stop()
        this.open = open
        glide.settle(targetPx, open)
        report(if (open) "didShow" else "didHide", 0)
    }

    /** Ends without a report. */
    fun stop() {
        if (!isRunning) return
        isRunning = false
        animator.cancel()
    }

    override fun onAnimationUpdate(animation: ValueAnimator) {
        val fraction = animation.animatedFraction
        // The animator's first call comes from start().
        if (!isRunning || fraction == 0f) return
        if (!hasMoved) logImeTime("moved")
        hasMoved = true
        glide.at(fraction)
        report("move", DURATION_MS)
    }

    override fun onAnimationEnd(animation: Animator) {
        if (!isRunning) return
        isRunning = false
        glide.at(1f)
        report(if (open) "didShow" else "didHide", 0)
    }

    private fun report(state: String, durationMs: Long) =
        root.emitKeyboardEvent(state, glide.overlapPx, glide.targetPx, glide.progress, durationMs)

    private companion object {
        const val DURATION_MS = 160L
        val SHOW = PathInterpolator(0f, 1.1f, 0f, 1f)
        val HIDE = PathInterpolator(0.4f, 0f, 1f, 1f)
    }
}
