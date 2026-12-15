package com.bakenative

import android.view.View
import androidx.transition.Transition

/**
 * AndroidX hides the outgoing shared element (ChangeTransform's ghost leaves its `transitionAlpha`
 * at 0) and only a reverse morph shows it again. Show the source once the push ends, as UIKit does,
 * so a screen that comes back another way (replace, then back) does not lose it at its next redraw.
 */
internal fun Transition.showsSourceWhenDone(source: View): Transition = addListener(
    object : Transition.TransitionListener {
        private fun show(transition: Transition) {
            transition.removeListener(this)
            source.transitionAlpha = 1f
        }

        override fun onTransitionEnd(transition: Transition) = show(transition)
        override fun onTransitionCancel(transition: Transition) = show(transition)
        override fun onTransitionStart(transition: Transition) = Unit
        override fun onTransitionPause(transition: Transition) = Unit
        override fun onTransitionResume(transition: Transition) = Unit
    },
)
