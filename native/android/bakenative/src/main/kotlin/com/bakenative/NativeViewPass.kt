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
    private val onFrame = Runnable { runIfOpen() }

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
     * A view on the screen asks for a frame only. A list attaches its rows again and again while it
     * scrolls, and a layout pass of the window calls every layout listener, also the one that finds the
     * keyboard on Android 9 and 10. For a hidden view or one without a size, the top view asks for a layout.
     */
    private fun listen() {
        if (!listening) {
            listening = true
            view.viewTreeObserver.addOnPreDrawListener(this)
        }
        if (view.isShown && view.width > 0 && view.height > 0) {
            view.postOnAnimation(onFrame)
        } else {
            view.rootView.requestLayout()
        }
    }

    // Without a size it waits for the frame of the engine, which lays it out.
    private fun runIfOpen() {
        if (open && view.width > 0 && view.height > 0) run()
    }

    override fun onPreDraw(): Boolean {
        runIfOpen()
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
