package com.bakenative

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.animation.AnimationUtils
import android.view.animation.Interpolator
import android.view.animation.LinearInterpolator
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import androidx.transition.Transition
import androidx.transition.TransitionValues
import androidx.transition.Visibility
import java.util.EnumMap

/**
 * AndroidX [Visibility] transition executing an RNS v5 [ScreenTimeline].
 *
 * - Supports predictive back scrubbing via [isSeekingSupported] = `true` (scrubs linearly while
 *   seeked; applies each track's easing curve when played).
 * - Preserves exact [ScreenZOrder.UNDER] vs [ScreenZOrder.OVER] layering by hosting `UNDER`
 *   disappearing views in a transient ref-counted underlay child at index `0` of `sceneRoot`.
 * - Drives `View.alpha` directly (avoiding `TransitionUtils`'s `TRANSITION_ALPHA`) so `BakeView`
 *   never leaves `RenderNode.getTransitionAlpha()` out of sync.
 */
internal class BakeScreenTimelineTransition(
    internal val timeline: ScreenTimeline,
    internal val exitZOrder: ScreenZOrder,
    isAppearing: Boolean? = null,
) : Visibility() {
    init {
        if (isAppearing != null) {
            mode = if (isAppearing) MODE_IN else MODE_OUT
        }
    }

    override fun isSeekingSupported(): Boolean = true

    override fun onDisappear(
        sceneRoot: ViewGroup,
        startValues: TransitionValues?,
        startVisibility: Int,
        endValues: TransitionValues?,
        endVisibility: Int,
    ): Animator? {
        if (exitZOrder != ScreenZOrder.UNDER) {
            return super.onDisappear(sceneRoot, startValues, startVisibility, endValues, endVisibility)
        }
        val underlay = ScreenUnderlay.acquire(sceneRoot)
        val animator = super.onDisappear(underlay, startValues, startVisibility, endValues, endVisibility)
        if (animator == null) {
            underlay.release()
            return null
        }
        addListener(
            object : TransitionListener {
                private var released = false

                private fun release() {
                    if (released) return
                    released = true
                    removeListener(this)
                    // Post so Visibility's own overlay listener removes the view first. Not with
                    // View.post: a closed root would hold the task until it is attached again.
                    Handler(Looper.getMainLooper()).post { underlay.release() }
                }

                override fun onTransitionStart(transition: Transition) = Unit
                override fun onTransitionEnd(transition: Transition) = release()
                override fun onTransitionCancel(transition: Transition) = release()
                override fun onTransitionPause(transition: Transition) = Unit
                override fun onTransitionResume(transition: Transition) = Unit
            },
        )
        return animator
    }

    override fun onAppear(
        sceneRoot: ViewGroup,
        view: View,
        startValues: TransitionValues?,
        endValues: TransitionValues?,
    ): Animator = animate(view, sceneRoot)

    override fun onDisappear(
        sceneRoot: ViewGroup,
        view: View,
        startValues: TransitionValues?,
        endValues: TransitionValues?,
    ): Animator = animate(view, sceneRoot)

    private fun animate(
        view: View,
        sceneRoot: ViewGroup,
    ): Animator {
        val realContainer = ScreenUnderlay.realContainerOf(sceneRoot)
        val metrics = ScreenLayoutMetrics.of(view, realContainer)
        return createTimelineAnimator(view, timeline, metrics, rootTransition)
    }
}

/** The page a transition moves: the container itself, or the view inside it. */
private fun pageOf(view: View): BakePageContainer? =
    generateSequence<Any>(view) { (it as? View)?.parent }.firstNotNullOfOrNull { it as? BakePageContainer }

internal data class ScreenLayoutMetrics(
    val containerWidth: Int,
    val containerHeight: Int,
    val density: Float,
    val isRTL: Boolean,
) {
    companion object {
        internal fun of(
            view: View,
            container: ViewGroup,
        ): ScreenLayoutMetrics {
            val width = if (container.width > 0) container.width else view.width
            val height = if (container.height > 0) container.height else view.height
            return ScreenLayoutMetrics(
                containerWidth = width,
                containerHeight = height,
                density = view.resources.displayMetrics.density,
                isRTL = pageOf(view)?.rtl ?: (container.layoutDirection == View.LAYOUT_DIRECTION_RTL),
            )
        }
    }
}

internal fun ScreenLength.toPx(
    axis: ScreenAxis,
    metrics: ScreenLayoutMetrics,
): Float {
    val px =
        when (this) {
            is ScreenLength.Dp -> value * metrics.density
            is ScreenLength.Percent ->
                fraction *
                    when (axis) {
                        ScreenAxis.X, ScreenAxis.LOGICAL_X -> metrics.containerWidth
                        ScreenAxis.Y -> metrics.containerHeight
                    }
        }
    return if (axis == ScreenAxis.LOGICAL_X && metrics.isRTL) -px else px
}

internal object ScreenInterpolators {
    private val CSS_EASE_IN = ScreenEasing.Bezier(0.42f, 0f, 1f, 1f)
    private val CSS_EASE_OUT = ScreenEasing.Bezier(0f, 0f, 0.58f, 1f)
    private val CSS_EASE_IN_OUT = ScreenEasing.Bezier(0.42f, 0f, 0.58f, 1f)

    // Material 3 easing tokens (https://m3.material.io/styles/motion/easing-and-duration/tokens-specs).
    private val M3_STANDARD = ScreenEasing.Bezier(0.2f, 0f, 0f, 1f)
    private val M3_STANDARD_ACCELERATE = ScreenEasing.Bezier(0.3f, 0f, 1f, 1f)
    private val M3_STANDARD_DECELERATE = ScreenEasing.Bezier(0f, 0f, 0f, 1f)
    private val M3_EMPHASIZED_ACCELERATE = ScreenEasing.Bezier(0.3f, 0f, 0.8f, 0.15f)
    private val M3_EMPHASIZED_DECELERATE = ScreenEasing.Bezier(0.05f, 0.7f, 0.1f, 1f)

    private val cache = EnumMap<ScreenEasingName, Interpolator>(ScreenEasingName::class.java)

    internal fun of(
        easing: ScreenEasing,
        context: Context,
    ): Interpolator =
        when (easing) {
            is ScreenEasing.Bezier -> easing.toInterpolator()
            is ScreenEasing.Named -> cache.getOrPut(easing.name) { load(easing.name, context) }
        }

    private fun load(
        name: ScreenEasingName,
        context: Context,
    ): Interpolator =
        when (name) {
            ScreenEasingName.LINEAR -> LinearInterpolator()
            ScreenEasingName.EASE_IN -> CSS_EASE_IN.toInterpolator()
            ScreenEasingName.EASE_OUT -> CSS_EASE_OUT.toInterpolator()
            ScreenEasingName.EASE_IN_OUT -> CSS_EASE_IN_OUT.toInterpolator()
            ScreenEasingName.STANDARD -> M3_STANDARD.toInterpolator()
            ScreenEasingName.STANDARD_ACCELERATE -> M3_STANDARD_ACCELERATE.toInterpolator()
            ScreenEasingName.STANDARD_DECELERATE -> M3_STANDARD_DECELERATE.toInterpolator()
            // Identical path data to Material 3 `emphasized`, public on API 28+ (minSdk is 29).
            ScreenEasingName.EMPHASIZED ->
                runCatching {
                    AnimationUtils.loadInterpolator(context, android.R.interpolator.fast_out_extra_slow_in)
                }.getOrElse { LinearInterpolator() }
            ScreenEasingName.EMPHASIZED_ACCELERATE -> M3_EMPHASIZED_ACCELERATE.toInterpolator()
            ScreenEasingName.EMPHASIZED_DECELERATE -> M3_EMPHASIZED_DECELERATE.toInterpolator()
            ScreenEasingName.ACCELERATE_DECELERATE ->
                runCatching {
                    AnimationUtils.loadInterpolator(context, android.R.interpolator.accelerate_decelerate)
                }.getOrElse { LinearInterpolator() }
            ScreenEasingName.ACCELERATE_QUINT ->
                runCatching {
                    AnimationUtils.loadInterpolator(context, android.R.interpolator.accelerate_quint)
                }.getOrElse { LinearInterpolator() }
            ScreenEasingName.DECELERATE_QUINT ->
                runCatching {
                    AnimationUtils.loadInterpolator(context, android.R.interpolator.decelerate_quint)
                }.getOrElse { LinearInterpolator() }
        }

    private fun ScreenEasing.Bezier.toInterpolator(): Interpolator =
        runCatching { PathInterpolator(x1, y1, x2, y2) }.getOrElse { LinearInterpolator() }
}

private interface ScreenTrackBinding {
    fun apply(timeMs: Float, eased: Boolean)
    fun onStart() = Unit
    fun onPause() = Unit
    fun restore()
}

private enum class ScreenViewTarget {
    TRANSLATION_X,
    TRANSLATION_Y,
    ALPHA,
    SCALE,
    ;

    val restValue: Float
        get() =
            when (this) {
                TRANSLATION_X, TRANSLATION_Y -> 0f
                ALPHA, SCALE -> 1f
            }
}

private class ScreenViewPropertyBinding(
    private val view: View,
    private val target: ScreenViewTarget,
    private val from: Float,
    private val to: Float,
    private val timing: ScreenTiming,
    private val interpolator: Interpolator,
) : ScreenTrackBinding {
    override fun apply(timeMs: Float, eased: Boolean) {
        val progress = timing.progressAt(timeMs)
        val factor = if (eased) interpolator.getInterpolation(progress) else progress
        set(from + (to - from) * factor)
    }

    override fun restore() = set(target.restValue)

    private fun set(value: Float) {
        when (target) {
            ScreenViewTarget.TRANSLATION_X -> view.translationX = value
            ScreenViewTarget.TRANSLATION_Y -> view.translationY = value
            ScreenViewTarget.ALPHA -> view.alpha = value
            ScreenViewTarget.SCALE -> {
                view.scaleX = value
                view.scaleY = value
            }
        }
    }
}

private class ScreenScrimBinding(
    private val host: ViewGroup,
    color: Int,
    private val from: Float,
    private val to: Float,
    private val timing: ScreenTiming,
    private val interpolator: Interpolator,
) : ScreenTrackBinding {
    private var attached = false
    private val scrim =
        View(host.context).apply {
            setBackgroundColor(color)
            alpha = from
        }

    private fun ensureAttached() {
        val w = host.width
        val h = host.height
        if (w <= 0 || h <= 0) return
        if (scrim.width != w || scrim.height != h) {
            scrim.layout(0, 0, w, h)
        }
        if (!attached) {
            attached = true
            host.overlay.add(scrim)
        }
    }

    override fun apply(timeMs: Float, eased: Boolean) {
        // Predictive-back seeking invokes apply() without animator.start(); attach lazily on first non-zero alpha or active seek.
        if (timeMs > 0f || from > 0f) ensureAttached()
        val progress = timing.progressAt(timeMs)
        val factor = if (eased) interpolator.getInterpolation(progress) else progress
        scrim.alpha = from + (to - from) * factor
    }

    override fun onStart() = ensureAttached()

    override fun onPause() = restore()

    override fun restore() {
        if (attached) {
            attached = false
            host.overlay.remove(scrim)
        }
    }
}

private fun bindTrack(
    track: ScreenTrack,
    view: View,
    metrics: ScreenLayoutMetrics,
): ScreenTrackBinding {
    val interpolator = ScreenInterpolators.of(track.timing.easing, view.context)
    return when (track) {
        is ScreenTrack.Translate ->
            ScreenViewPropertyBinding(
                view = view,
                target =
                    when (track.axis) {
                        ScreenAxis.X, ScreenAxis.LOGICAL_X -> ScreenViewTarget.TRANSLATION_X
                        ScreenAxis.Y -> ScreenViewTarget.TRANSLATION_Y
                    },
                from = track.from.toPx(track.axis, metrics),
                to = track.to.toPx(track.axis, metrics),
                timing = track.timing,
                interpolator = interpolator,
            )
        is ScreenTrack.Property ->
            ScreenViewPropertyBinding(
                view = view,
                target =
                    when (track.property) {
                        ScreenViewProperty.OPACITY -> ScreenViewTarget.ALPHA
                        ScreenViewProperty.SCALE -> ScreenViewTarget.SCALE
                    },
                from = track.from,
                to = track.to,
                timing = track.timing,
                interpolator = interpolator,
            )
        is ScreenTrack.Dim -> {
            val host = view as? ViewGroup
            if (host != null) {
                ScreenScrimBinding(host, track.color, track.from, track.to, track.timing, interpolator)
            } else {
                object : ScreenTrackBinding {
                    override fun apply(timeMs: Float, eased: Boolean) = Unit
                    override fun restore() = Unit
                }
            }
        }
    }
}

private fun createTimelineAnimator(
    view: View,
    timeline: ScreenTimeline,
    metrics: ScreenLayoutMetrics,
    rootTransition: Transition,
): Animator {
    val bindings = Array(timeline.tracks.size) { bindTrack(timeline.tracks[it], view, metrics) }
    val listener = TimelineAnimatorListener(bindings)

    // Apply initial frame immediately so an entering screen with startOffset alpha (e.g. default
    // push fade 50..133ms) never flashes opaque before the first choreographer tick.
    for (i in bindings.indices) {
        bindings[i].apply(0f, eased = false)
    }

    return ValueAnimator.ofFloat(0f, 1f).apply {
        duration = timeline.durationMs
        interpolator = LinearInterpolator()
        addUpdateListener { animator ->
            val timeMs = animator.animatedFraction * timeline.durationMs
            val eased = animator.isStarted
            for (i in bindings.indices) {
                bindings[i].apply(timeMs, eased)
            }
        }
        addListener(listener)
        addPauseListener(listener)
        rootTransition.addListener(listener)
    }
}

private class TimelineAnimatorListener(
    private val bindings: Array<ScreenTrackBinding>,
) : AnimatorListenerAdapter(), Transition.TransitionListener {
    override fun onAnimationStart(animation: Animator) = forEach { it.onStart() }

    override fun onAnimationStart(animation: Animator, isReverse: Boolean) = forEach { it.onStart() }

    override fun onAnimationResume(animation: Animator) = forEach { it.onStart() }

    override fun onAnimationPause(animation: Animator) = forEach { it.onPause() }

    override fun onAnimationEnd(animation: Animator) = forEach { it.restore() }

    override fun onAnimationEnd(animation: Animator, isReverse: Boolean) {
        if (!isReverse) forEach { it.restore() }
    }

    override fun onAnimationCancel(animation: Animator) = forEach { it.restore() }

    override fun onTransitionStart(transition: Transition) = Unit

    override fun onTransitionEnd(transition: Transition) {
        forEach { it.restore() }
        transition.removeListener(this)
    }

    override fun onTransitionEnd(transition: Transition, isReverse: Boolean) = onTransitionEnd(transition)

    override fun onTransitionCancel(transition: Transition) {
        forEach { it.restore() }
        transition.removeListener(this)
    }

    override fun onTransitionPause(transition: Transition) = Unit

    override fun onTransitionResume(transition: Transition) = Unit

    private inline fun forEach(action: (ScreenTrackBinding) -> Unit) {
        for (i in bindings.indices) action(bindings[i])
    }
}

/**
 * Child `0` of a scene root while `UNDER` transitions run in it. The scene root is its only owner, so
 * closing the root in the middle of a transition frees both.
 */
private class ScreenUnderlay(context: Context) : FrameLayout(context) {
    private var transitions = 0

    init {
        clipChildren = false
        clipToPadding = false
        isTransitionGroup = false
    }

    fun release() {
        transitions--
        if (transitions == 0) (parent as? ViewGroup)?.removeView(this)
    }

    companion object {
        fun acquire(sceneRoot: ViewGroup): ScreenUnderlay {
            val underlay = find(sceneRoot) ?: ScreenUnderlay(sceneRoot.context).also { sceneRoot.addView(it, 0) }
            underlay.transitions++
            val w = maxOf(0, sceneRoot.width)
            val h = maxOf(0, sceneRoot.height)
            underlay.measure(
                View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY),
            )
            underlay.layout(0, 0, w, h)
            return underlay
        }

        private fun find(sceneRoot: ViewGroup): ScreenUnderlay? {
            for (i in 0 until sceneRoot.childCount) {
                (sceneRoot.getChildAt(i) as? ScreenUnderlay)?.let { return it }
            }
            return null
        }

        fun realContainerOf(sceneRoot: ViewGroup): ViewGroup =
            (sceneRoot as? ScreenUnderlay)?.parent as? ViewGroup ?: sceneRoot
    }
}
