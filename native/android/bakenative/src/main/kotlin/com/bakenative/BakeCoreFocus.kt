package com.bakenative

import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import java.util.WeakHashMap

/**
 * The views the core counts as focused, at most one per root: the last one it gave the focus, or the
 * text field that the user focused since. The core notes such a report and sends no command back, so
 * the host has to note it too.
 *
 * An overlay that moves into a dialog's window and back is a move only for Android: a view that
 * leaves its parent loses its Android focus, so the focus is given back once the view is in its new
 * place.
 *
 * An entry goes when the core or the user takes the focus away, another view of the root gets it, the
 * view is released, or the document ends. The keys are weak, so a view that misses all of these is
 * not kept alive either.
 */
internal object BakeCoreFocus {
    private val focused = WeakHashMap<View, Boolean>()
    private var moving: View? = null

    fun set(host: BakeViewHost, view: View, active: Boolean) {
        if (!active) {
            focused.remove(view)
            return
        }
        focused.keys.removeAll { it !== view && it in host.viewNodePtrs }
        focused[view] = true
    }

    /** The document of [host] ends: what its overlays hold loses the focus for good, with its events. */
    fun endDocument(host: BakeViewHost) {
        focused.keys.removeAll { it in host.viewNodePtrs }
    }

    /** [view] loses or gets its Android focus only because its overlay moves: no event for the app. */
    fun isMoving(view: View): Boolean = moving === view

    /**
     * Removes [child] from [parent]. If it holds the focus, Android would focus the first view left
     * in the window that takes it, such as a text field, which the app did not ask for. So the window
     * blocks its descendants meanwhile. Outside touch mode the page itself takes the focus, as in
     * `bindViewHost`, so that it still gets the keys.
     */
    fun removeChild(parent: ViewGroup, child: View) {
        if (!child.hasFocus()) {
            parent.removeView(child)
            return
        }
        val held = child.findFocus()?.takeIf { it in focused }
        val inTouchMode = child.isInTouchMode
        blockingDescendants(parent.rootView as ViewGroup) {
            whileMoving(held) { parent.removeView(child) }
        }
        if (inTouchMode) return
        val page = pageOf(parent) ?: return
        blockingDescendants(page) { page.requestFocus() }
    }

    fun addOverlay(parent: ViewGroup, overlay: View, index: Int = -1) {
        parent.addView(overlay, index)
        val view = focusedInside(overlay) ?: return
        if (view.isFocused) return
        val field = view as? EditText
        val start = field?.selectionStart ?: -1
        val end = field?.selectionEnd ?: -1
        whileMoving(view) { takeFocus(view) }
        // A text field may move its caret when it gets the focus.
        if (field != null && start >= 0 && (field.selectionStart != start || field.selectionEnd != end)) {
            field.setSelection(start, end)
        }
    }

    private fun focusedInside(overlay: View): View? {
        for (view in focused.keys) {
            var current: Any? = view
            while (current is View) {
                if (current === overlay) return view
                current = current.parent
            }
        }
        return null
    }

    private fun pageOf(view: View): BakeNativeRootView? {
        var current: Any? = view
        while (current is View) {
            if (current is BakeNativeRootView) return current
            current = current.parent
        }
        return null
    }

    private inline fun blockingDescendants(group: ViewGroup, block: () -> Unit) {
        val before = group.descendantFocusability
        group.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        try {
            block()
        } finally {
            group.descendantFocusability = before
        }
    }

    private inline fun whileMoving(view: View?, block: () -> Unit) {
        val before = moving
        moving = view
        try {
            block()
        } finally {
            moving = before
        }
    }
}
