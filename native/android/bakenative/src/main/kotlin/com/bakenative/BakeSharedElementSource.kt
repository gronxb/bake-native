package com.bakenative

import android.view.View
import androidx.transition.Transition

/**
 * Returns the source of a zoom to how it was once a morph that involves it ends, as UIKit does.
 *
 * AndroidX hides the outgoing shared element (ChangeTransform's ghost leaves its `transitionAlpha`
 * at 0) and only a reverse morph shows it again, so a screen that comes back another way (replace,
 * then back) would lose it at its next redraw.
 *
 * The return morph also repaints the hidden source at the morph's sizes through its ghost, then lays
 * it out at its own size while it is still hidden, which Android does not invalidate. The renderer
 * would keep drawing the enlarged recording until something else repaints the view, so repaint it on
 * the next frame, once the transition has shown it again.
 */
internal fun Transition.restoresSourceWhenDone(source: View): Transition = addListener(
    object : Transition.TransitionListener {
        private fun restore() {
            BakeAndroid9Calls.setTransitionAlpha(source, 1f)
            source.postInvalidateOnAnimation()
        }

        override fun onTransitionEnd(transition: Transition) = restore()
        override fun onTransitionCancel(transition: Transition) = restore()
        override fun onTransitionStart(transition: Transition) = Unit
        override fun onTransitionPause(transition: Transition) = Unit
        override fun onTransitionResume(transition: Transition) = Unit
    },
)
