package com.bakenative

import android.view.View
import android.view.ViewGroup
import java.util.WeakHashMap

/**
 * The views the core counts as focused, at most one per root. The core owns the focus. An overlay
 * that moves into a dialog's window and back is a move only for Android: a view that leaves its
 * parent loses its Android focus, so the focus is given back once the view is in its new place.
 */
internal object BakeCoreFocus {
    private val focused = WeakHashMap<View, Boolean>()
    private var moving = false

    fun set(view: View, active: Boolean) {
        if (active) focused[view] = true else focused.remove(view)
    }

    /** [view] loses or gets its Android focus only because its overlay moves: no event for the app. */
    fun isMoving(view: View): Boolean = moving && focused.containsKey(view)

    /**
     * Removes [overlay]. In touch mode Android would then focus the first text field left in the
     * window, which the app did not ask for, so the window blocks its descendants meanwhile.
     */
    fun removeOverlay(parent: ViewGroup, overlay: View) {
        if (!overlay.hasFocus()) {
            parent.removeView(overlay)
            return
        }
        val window = if (overlay.isInTouchMode) parent.rootView as? ViewGroup else null
        val focusability = window?.descendantFocusability
        window?.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        try {
            whileMoving { parent.removeView(overlay) }
        } finally {
            if (window != null && focusability != null) window.descendantFocusability = focusability
        }
    }

    fun addOverlay(parent: ViewGroup, overlay: View, index: Int = -1) {
        parent.addView(overlay, index)
        val view = focusedInside(overlay) ?: return
        if (!view.isFocused) whileMoving { takeFocus(view) }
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

    private inline fun whileMoving(block: () -> Unit) {
        val before = moving
        moving = true
        try {
            block()
        } finally {
            moving = before
        }
    }
}
