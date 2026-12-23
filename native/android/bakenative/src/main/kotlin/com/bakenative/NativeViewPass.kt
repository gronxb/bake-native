package com.bakenative

import android.view.View
import android.view.ViewTreeObserver

/**
 * One measure and layout of an app's native view, right before its window draws. The engine places
 * these views itself, so Android's own layout pass does not reach them.
 *
 * It belongs to the window of [view]: a modal or a sheet draws on its own, whatever the page does. A
 * request of a view without a window or without a size stays open until it has both.
 */
internal class NativeViewPass(private val view: View, private val layOut: () -> Unit) :
    View.OnAttachStateChangeListener, ViewTreeObserver.OnPreDrawListener {
    private var open = false
    private var listening = false

    init {
        view.addOnAttachStateChangeListener(this)
    }

    /** The view needs a new layout, at the size it has. The engine and the page are not asked. */
    fun ask() {
        open = true
        if (view.isAttachedToWindow) listen()
    }

    /** Lays the view out now, or after it is attached: Compose throws when it is measured before that. */
    fun run() {
        if (!view.isAttachedToWindow) {
            open = true
            return
        }
        // Cleared first: a request that the view makes during its own layout is for the next frame.
        open = false
        layOut()
    }

    /**
     * The listener stays until the view leaves the window: adding it for each request would copy the
     * list of listeners. The top view asks for the frame, because `invalidate()` does not start one for
     * a view that is hidden, or that was not drawn since it asked before. The host's own views are not
     * measured again.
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
        if (open) listen()
    }

    override fun onViewDetachedFromWindow(v: View) {
        if (!listening) return
        listening = false
        view.viewTreeObserver.removeOnPreDrawListener(this)
    }
}
