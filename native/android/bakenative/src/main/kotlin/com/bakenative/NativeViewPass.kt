package com.bakenative

import android.view.View
import android.view.ViewTreeObserver

/**
 * One measure and layout of an app's native view, right before its window draws. The engine places
 * these views itself, so Android's own layout pass does not reach them.
 *
 * It belongs to the window of [view]: a modal or a sheet draws on its own, whatever the page does.
 */
internal class NativeViewPass(private val view: View, private val layOut: () -> Unit) :
    View.OnAttachStateChangeListener, ViewTreeObserver.OnPreDrawListener {
    private var open = false
    private var listening = false

    init {
        view.addOnAttachStateChangeListener(this)
    }

    /** Lays the view out now, or after it is attached: Compose throws when it is measured before that. */
    fun run() {
        if (!view.isAttachedToWindow) {
            open = true
            return
        }
        open = false
        layOut()
    }

    /**
     * The top view asks for the frame, because `invalidate()` does not start one for a view that is
     * hidden or has no size. The host's own views are not measured again.
     */
    private fun listen() {
        if (!listening) {
            listening = true
            view.viewTreeObserver.addOnPreDrawListener(this)
        }
        view.rootView.requestLayout()
    }

    override fun onPreDraw(): Boolean {
        // Without a size it waits for the frame of the engine, which lays it out.
        if (open && view.width > 0 && view.height > 0) run()
        return true
    }

    override fun onViewAttachedToWindow(v: View) {
        // Also after a move to another window: Compose builds its content again there.
        open = true
        listen()
    }

    override fun onViewDetachedFromWindow(v: View) {
        if (!listening) return
        listening = false
        view.viewTreeObserver.removeOnPreDrawListener(this)
    }
}
