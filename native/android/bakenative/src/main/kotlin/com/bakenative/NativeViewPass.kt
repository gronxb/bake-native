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
    private val onFrame = Runnable { runIfOpen() }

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
        planted = ByteArray(16)
        layOut()
    }

    /**
     * A view on the screen asks for a frame, not for a layout pass of the window: a list attaches its rows
     * again and again while it scrolls, and each pass calls every layout listener, also the one that finds
     * the keyboard on Android 9 and 10. Any other view asks for nothing: when it is shown or gets its size,
     * the window draws a frame.
     *
     * The listener stays until the view leaves the window: adding it for each request would copy the list
     * of listeners.
     */
    private fun listen() {
        if (!listening) {
            listening = true
            view.viewTreeObserver.addOnPreDrawListener(this)
        }
        if (view.isShown && view.width > 0 && view.height > 0) {
            view.postOnAnimation(onFrame)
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

    private companion object {
        /** A field, so that no compiler can leave the allocation out. */
        @JvmStatic var planted: ByteArray? = null
    }
}
