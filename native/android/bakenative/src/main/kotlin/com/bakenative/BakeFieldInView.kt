package com.bakenative

import android.graphics.Rect
import android.view.View

/**
 * Keeps the focused field visible when the root gets shorter, as the keyboard makes it with `adjustResize`. Android's own
 * `ScrollView` does the same: only a field that was visible is followed, and nothing scrolls back afterwards.
 */
internal class BakeFieldInView {
    private var field: BakeTextInput? = null
    private var caretWasVisible = false
    private val rect = Rect()

    /** The root has its new height, and all views in it still have their old place. */
    fun remember(root: BakeNativeRootView, height: Int, oldHeight: Int) {
        field = null
        if (height >= oldHeight) return
        val focused = root.findFocus() as? BakeTextInput ?: return
        focused.getDrawingRect(rect)
        if (!isVisible(root, focused, oldHeight)) return
        caretLine(focused)
        caretWasVisible = isVisible(root, focused, oldHeight)
        field = focused
    }

    /** All views have their new place. Shows the whole field, or its caret where the field does not fit. */
    fun keep(root: BakeNativeRootView) {
        val focused = field ?: return
        field = null
        var view: View? = focused
        while (view != null && view !== root) {
            if (view is BakeScroll) {
                focused.getDrawingRect(rect)
                if (rect.height() > view.height) {
                    if (!caretWasVisible) return
                    caretLine(focused)
                }
                view.offsetDescendantRectToMyCoords(focused, rect)
                view.reveal(rect)
            }
            view = view.parent as? View
        }
    }

    /** Android adds the bottom padding of the field to the caret's line. */
    private fun caretLine(field: BakeTextInput) {
        field.getFocusedRect(rect)
        rect.bottom -= field.extendedPaddingBottom
    }

    /** Whether a part of [rect], in the coordinates of [from], shows through each scroll view and the root. */
    private fun isVisible(root: View, from: View, rootHeight: Int): Boolean {
        var view = from
        while (view !== root) {
            rect.offset(view.left - view.scrollX, view.top - view.scrollY)
            view = view.parent as? View ?: return false
            if (view is BakeScroll &&
                !rect.intersect(view.scrollX, view.scrollY, view.scrollX + view.width, view.scrollY + view.height)
            ) {
                return false
            }
        }
        return rect.intersect(0, 0, root.width, rootHeight)
    }
}
