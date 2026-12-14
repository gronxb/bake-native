package com.bakenative

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.view.View
import android.view.ViewGroup
import android.view.animation.AnimationUtils
import android.view.animation.LinearInterpolator
import androidx.transition.ChangeBounds
import androidx.transition.ChangeClipBounds
import androidx.transition.ChangeImageTransform
import androidx.transition.ChangeTransform
import androidx.transition.Fade
import androidx.transition.Transition
import androidx.transition.TransitionSet
import androidx.transition.TransitionValues
import java.util.WeakHashMap

/** A fresh set of AndroidX transitions for one push and its matching back operation. */
class BakeScreenTransition(
    val enter: Transition? = Fade(),
    val exit: Transition? = Fade(),
    val popEnter: Transition? = exit,
    val popExit: Transition? = enter,
    val sharedElement: Transition? = null,
    val sharedElementReturn: Transition? = sharedElement,
) {
    internal companion object {
        val builtIns: Map<String, (Map<*, *>) -> BakeScreenTransition> = mapOf(
            "default" to { BakeScreenTransition(enter = PageFade(1f), exit = PageFade(-1f)) },
            "zoom" to {
                BakeScreenTransition(
                    sharedElement = TransitionSet()
                        .addTransition(ChangeBounds())
                        .addTransition(ChangeClipBounds())
                        .addTransition(ChangeTransform())
                        .addTransition(ChangeImageTransform())
                        .setDuration(300),
                )
            },
        )
    }
}

// Matches AOSP Android 13+ / react-native-screens default (`rns_default_enter/exit_*`):
// - Slide: ±10% horizontal over 450ms with `@android:interpolator/fast_out_extra_slow_in`.
// - Because `androidx.transition.Visibility` moves the disappearing view into `sceneRoot.overlay`
//   (drawn on top of the appearing child in both push and pop), fading the disappearing view
//   `1 -> 0` over the exact RNS linear alpha window produces the exact same composited result as
//   RNS's `zAdjustment="top"` animations with zero double-exposure or opaque overlay occlusion:
//   - Push enter (`direction > 0`, appearing underneath): `0 -> 1` over 0..50ms (opaque before exit fades).
//   - Push exit  (`direction < 0`, disappearing on top):  `1 -> 0` over 50..133ms (`rns_default_enter_in`).
//   - Pop enter  (`direction < 0`, appearing underneath): `1 -> 1` solid underneath (`rns_default_exit_in`).
//   - Pop exit   (`direction > 0`, disappearing on top):  `1 -> 0` over 35..118ms (`rns_default_exit_out`).
// Animate View.ALPHA explicitly instead of androidx.transition.Fade's TRANSITION_ALPHA so
// BakeView's custom onSetAlpha never leaves RenderNode.getTransitionAlpha out of sync at 0.
internal class PageFade(private val direction: Float) : Fade() {
    override fun onAppear(root: ViewGroup, view: View, start: TransitionValues?, end: TransitionValues?) =
        move(root, view, true)

    override fun onDisappear(root: ViewGroup, view: View, start: TransitionValues?, end: TransitionValues?) =
        move(root, view, false)

    private fun move(root: ViewGroup, view: View, entering: Boolean): Animator {
        val existing = activeSlides[view]
        val origin = existing?.origin ?: view.translationX
        val originAlpha = existing?.originAlpha ?: view.alpha
        val width = if (view.width > 0) view.width else root.width
        val offset = direction * width * if (root.layoutDirection == View.LAYOUT_DIRECTION_RTL) -SLIDE_FRACTION else SLIDE_FRACTION
        val from = if (existing != null) view.translationX else if (entering) origin + offset else origin
        val to = if (entering) origin else origin + offset
        val isForeground = direction > 0f
        val fromAlpha = when {
            existing != null -> view.alpha
            entering && isForeground -> 0f
            else -> originAlpha
        }
        val toAlpha = if (entering) originAlpha else 0f
        if (entering && isForeground && existing == null) view.alpha = 0f
        val slideInterpolator = AnimationUtils.loadInterpolator(
            root.context,
            android.R.interpolator.fast_out_extra_slow_in,
        )
        val slide = ObjectAnimator.ofFloat(view, View.TRANSLATION_X, from, to).apply {
            duration = SLIDE_DURATION_MS
            interpolator = slideInterpolator
        }
        val fade = ObjectAnimator.ofFloat(view, View.ALPHA, fromAlpha, toAlpha).apply {
            interpolator = LinearInterpolator()
            if (existing != null) {
                duration = ALPHA_DURATION_MS
            } else if (!entering) {
                startDelay = if (isForeground) EXIT_ALPHA_DELAY_MS else ENTER_ALPHA_DELAY_MS
                duration = ALPHA_DURATION_MS
            } else if (isForeground) {
                duration = ENTER_ALPHA_DELAY_MS
            } else {
                duration = SLIDE_DURATION_MS
            }
        }
        return AnimatorSet().apply {
            playTogether(fade, slide)
            val token = ActiveSlide(origin, originAlpha)
            activeSlides[view] = token
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (activeSlides[view] === token) {
                        activeSlides.remove(view)
                        view.translationX = origin
                        view.alpha = originAlpha
                    }
                }
            })
        }
    }

    private class ActiveSlide(val origin: Float, val originAlpha: Float)

    private companion object {
        const val SLIDE_FRACTION = 0.1f
        const val SLIDE_DURATION_MS = 450L
        const val ALPHA_DURATION_MS = 83L
        const val ENTER_ALPHA_DELAY_MS = 50L
        const val EXIT_ALPHA_DELAY_MS = 35L
        val activeSlides = WeakHashMap<View, ActiveSlide>()
    }
}
