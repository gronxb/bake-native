package com.bakenative

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.view.View
import android.view.ViewGroup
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

// Android's forward motion brings the new page in from the trailing edge.
// Reusing the same transitions for pop reverses the two pages' roles.
internal class PageFade(private val direction: Float) : Fade() {
    override fun onAppear(root: ViewGroup, view: View, start: TransitionValues?, end: TransitionValues?) =
        move(root, view, super.onAppear(root, view, start, end), true)

    override fun onDisappear(root: ViewGroup, view: View, start: TransitionValues?, end: TransitionValues?) =
        move(root, view, super.onDisappear(root, view, start, end), false)

    private fun move(root: ViewGroup, view: View, fade: Animator?, entering: Boolean): Animator {
        val existing = activeSlides[view]
        val origin = existing?.origin ?: view.translationX
        val width = if (view.width > 0) view.width else root.width
        val offset = direction * width * if (root.layoutDirection == View.LAYOUT_DIRECTION_RTL) -0.1f else 0.1f
        val from = if (existing != null) view.translationX else if (entering) origin + offset else origin
        val to = if (entering) origin else origin + offset
        val slide = ObjectAnimator.ofFloat(view, View.TRANSLATION_X, from, to)
        return AnimatorSet().apply {
            if (fade == null) play(slide) else playTogether(fade, slide)
            val token = ActiveSlide(origin)
            activeSlides[view] = token
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (activeSlides[view] === token) {
                        activeSlides.remove(view)
                        view.translationX = origin
                    }
                }
            })
        }
    }

    private class ActiveSlide(val origin: Float)

    private companion object {
        val activeSlides = WeakHashMap<View, ActiveSlide>()
    }
}
