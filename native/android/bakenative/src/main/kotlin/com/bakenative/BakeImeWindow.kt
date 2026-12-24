package com.bakenative

import android.graphics.PixelFormat
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.view.WindowManager.LayoutParams

/**
 * Below API 30 a window with adjustNothing is told nothing about the keyboard, and its mode belongs to the
 * host. So while a text editor of a root or dialog in such a window has the focus, an empty window of one pixel
 * width stands on top of it and is told instead. It is attached to that window, laid out in the screen, and takes
 * neither the focus nor touches, so it is never the keyboard's target and no accessibility service lists it.
 * There is one for each window, however many roots are in it.
 */
internal class BakeImeWindow private constructor(private val decor: View) :
    ViewTreeObserver.OnGlobalFocusChangeListener, ViewTreeObserver.OnGlobalLayoutListener {
    private val watchers = ArrayList<BakeImeWatcher>(1)
    private var observed: ViewTreeObserver? = null
    private var failed = false

    /** The mode that [refresh] saw last. */
    private var wasToldNothing = false

    /** The view that is the whole of the extra window, or null while there is none. */
    var view: View? = null
        private set

    /** Open, but the system has not told it anything yet. */
    val isPending: Boolean get() = view?.isLaidOut == false

    fun add(watcher: BakeImeWatcher) {
        watchers += watcher
        if (observed == null) observed = decor.viewTreeObserver.also { it.addOnGlobalFocusChangeListener(this) }
        refresh()
    }

    fun remove(watcher: BakeImeWatcher) {
        watchers -= watcher
        refresh()
        if (watchers.isNotEmpty()) return
        observed?.let { if (it.isAlive) it.removeOnGlobalFocusChangeListener(this) }
        observed = null
        windows.remove(decor)
    }

    /**
     * Opens or closes the extra window. An open keyboard still has to be seen leaving after the focus has gone. With a floating
     * sheet on top it depends on the moment the sheet came. A keyboard was open: the window stays, also when that keyboard
     * closes, until the page's field loses the focus. None was open: there is no window while the sheet is on top.
     */
    fun refresh() {
        wasToldNothing = isToldNothing()
        if (watchers.isNotEmpty() && wasToldNothing && ((view != null && keyboardIsOpen()) || hasEditor())) open() else close()
    }

    /** For each layout of the page, so it only compares two values. */
    fun followMode() {
        if (isToldNothing() != wasToldNothing) refresh()
    }

    override fun onGlobalFocusChanged(oldFocus: View?, newFocus: View?) = refresh()

    /** The extra window was told something. */
    override fun onGlobalLayout() {
        val told = view ?: return
        // An event can take a root out of the window.
        for (i in watchers.indices.reversed()) watchers.getOrNull(i)?.onLayoutOf(told)
        refresh()
    }

    /** The system moves a window that does not fill the screen above the keyboard, so nothing covers that one. */
    fun isToldNothing(): Boolean {
        val params = decor.layoutParams as? LayoutParams ?: return false
        return params.height == ViewGroup.LayoutParams.MATCH_PARENT &&
            params.softInputMode and LayoutParams.SOFT_INPUT_MASK_ADJUST == LayoutParams.SOFT_INPUT_ADJUST_NOTHING
    }

    // Loops over indices: these two run in each layout of the extra window, and an iterator is an object.
    private fun keyboardIsOpen(): Boolean {
        for (i in watchers.indices) if (watchers[i].root.imeBottomInsetPx > 0) return true
        return false
    }

    private fun hasEditor(): Boolean {
        val focus = decor.findFocus()?.takeIf { it.onCheckIsTextEditor() } ?: return false
        for (i in watchers.indices) if (watchers[i].isOnTop && watchers[i].contains(focus)) return true
        return false
    }

    private fun open() {
        if (view != null || failed) return
        val token = decor.windowToken ?: return
        val params = LayoutParams(
            1, ViewGroup.LayoutParams.MATCH_PARENT, LayoutParams.TYPE_APPLICATION_PANEL,
            LayoutParams.FLAG_NOT_FOCUSABLE or LayoutParams.FLAG_NOT_TOUCHABLE or LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSPARENT,
        )
        params.gravity = Gravity.LEFT or Gravity.TOP
        params.softInputMode = LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        params.token = token
        params.title = TITLE
        val added = View(decor.context)
        added.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        added.viewTreeObserver.addOnGlobalLayoutListener(this)
        try {
            windowManagerOf(decor).addView(added, params)
            view = added
        } catch (e: RuntimeException) {
            // The window has just gone, or is itself attached to another one. The keyboard's height is not worth a crash.
            failed = true
            Log.w("BakeIme", "The keyboard's height is not known in this window: $e")
        }
    }

    private fun close() {
        val added = view ?: return
        view = null
        // With another mode the page's own window is told from now on, perhaps before the extra one was. So what was
        // asked, or is told as open, is read once more without the extra window.
        for (watcher in watchers) {
            val wasAsked = watcher.root.imeState.below30.question.gone(added)
            if (wasAsked || watcher.root.imeBottomInsetPx > 0) watcher.readLater()
        }
        val observer = added.viewTreeObserver
        if (observer.isAlive) observer.removeOnGlobalLayoutListener(this)
        try {
            windowManagerOf(decor).removeViewImmediate(added)
        } catch (e: IllegalArgumentException) {
            // The system took it away together with the window below it.
            Log.i("BakeIme", "The keyboard window was already gone: $e")
        }
    }

    companion object {
        /** What dumpsys calls it. */
        const val TITLE = "BakeNativeKeyboard"

        /** By the decor view. An entry lives as long as a watcher in that window. Main thread only. */
        private val windows = HashMap<View, BakeImeWindow>()

        var windowManagerOf: (View) -> WindowManager = { it.context.getSystemService(WindowManager::class.java) }

        fun of(decor: View): BakeImeWindow? = windows[decor]

        fun join(decor: View, watcher: BakeImeWatcher): BakeImeWindow =
            windows.getOrPut(decor) { BakeImeWindow(decor) }.also { it.add(watcher) }
    }
}
