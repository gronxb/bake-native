package com.bakenative

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.view.animation.PathInterpolator
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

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
 * The keyboard's movement where the system tells only the final height: below API 30, and from there on in a window that keeps
 * the insets for itself ([BakeImeInsetWatcher]). It has the time and the
 * curves of WindowInsetsAnimationCompat in AndroidX, and reports the same phases as [com.bakenative.newer.ImeAnimation30].
 * It does not follow the keyboard's own frames.
 * A change on the way, also back, gives the running movement another aim. The page hears one start and one end, as from
 * Android 11 on, where [ImeInsetsGate] keeps the phase open. AndroidX starts a second movement from the last final
 * height and lets the first one run on, so its values can jump.
 */
internal class BakeImeMotion(private val root: BakeNativeRootView) :
    AnimatorListenerAdapter(), ValueAnimator.AnimatorUpdateListener {
    private val glide = ImeGlide()
    private val animator = ValueAnimator.ofFloat(0f, 1f).setDuration(DURATION_MS)
    private var open = false

    /** The keyboard at its highest in this movement: the pan is measured against that one, also while it closes. */
    private var highestPx = 0

    var isRunning = false
        private set

    /** The page heard a start and still waits for the end. */
    private var isPhaseOpen = false

    /** It waits, and nothing moves that would bring the end. */
    val isUnsettled: Boolean get() = isPhaseOpen && !isRunning

    init {
        animator.addUpdateListener(this)
        animator.addListener(this)
    }

    fun start(targetPx: Int, open: Boolean, highestPx: Int) {
        stop()
        this.open = open
        this.highestPx = highestPx
        glide.aim(targetPx, open)
        if (!isPhaseOpen) report(if (open) "willShow" else "willHide", DURATION_MS)
        isPhaseOpen = true
        isRunning = true
        animator.interpolator = if (open) SHOW else HIDE
        animator.start()
    }

    /** At once: the user has turned animations off, or the page did not see the keyboard move. */
    fun settle(targetPx: Int, open: Boolean, highestPx: Int) {
        stop()
        this.open = open
        this.highestPx = highestPx
        glide.settle(targetPx, open)
        end()
    }

    /** The system's own animation may have told the page more since the last movement. */
    fun standsAt(overlapPx: Int, open: Boolean) {
        if (!isRunning && glide.overlapPx != overlapPx) glide.settle(overlapPx, open)
    }

    /** The system's own animation takes over, with a start and an end of its own. */
    fun leave() {
        stop()
        isPhaseOpen = false
    }

    /** Stands still without a report. The next [start] or [settle] goes on with the same phase. */
    fun stop() {
        if (!isRunning) return
        isRunning = false
        animator.cancel()
    }

    override fun onAnimationUpdate(animation: ValueAnimator) {
        val fraction = animation.animatedFraction
        // The animator's first call comes from start().
        if (!isRunning || fraction == 0f) return
        glide.at(fraction)
        report("move", DURATION_MS)
    }

    override fun onAnimationEnd(animation: Animator) {
        if (!isRunning) return
        isRunning = false
        glide.at(1f)
        end()
    }

    private fun end() {
        isPhaseOpen = false
        report(if (open) "didShow" else "didHide", 0)
    }

    private fun report(state: String, durationMs: Long) =
        root.emitKeyboardEvent(state, glide.overlapPx, glide.targetPx, glide.progress, durationMs, root.imePanPx(highestPx))

    private companion object {
        const val DURATION_MS = 160L
        val SHOW = PathInterpolator(0f, 1.1f, 0f, 1f)
        val HIDE = PathInterpolator(0.4f, 0f, 1f, 1f)
    }
}
