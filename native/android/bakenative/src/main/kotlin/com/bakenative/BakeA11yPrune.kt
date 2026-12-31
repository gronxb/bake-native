package com.bakenative

import android.os.Build
import android.view.View
import android.view.ViewGroup

/**
 * Which children a generic container leaves out of the accessibility tree.
 *
 * Chromium keeps generic, unnamed, non-interactive elements (a `<div>` with no text, role, name,
 * focus or handlers, and nothing like that inside it) out of the platform accessibility tree.
 * Android leaves such a view out only for services that skip views that are not important for
 * accessibility; a service that asks for every view (UI Automator, test drivers) gets one node per
 * view, so a stage of 2,400 plain tiles costs 2,400 nodes per snapshot. A plain [BakeView] whose
 * whole visible subtree exposes nothing is therefore dropped, as Chromium drops it.
 *
 * Kept: any view that is not a plain [BakeView] (text, images, inputs, scroll containers, native
 * views), and any view that has a role, name, test id, focus, click, long-click or context-click
 * handling, an accessibility delegate or listener (which make Android treat it as important), a
 * live region, a pane title or a state description, or a descendant with any of these.
 */
internal object BakeA11yPrune {
    /** Whether [view] and every visible view inside it expose nothing to assistive technology. */
    fun isInert(view: View): Boolean {
        // Android never lists a child that is not visible, so it adds nothing here either.
        if (view.visibility != View.VISIBLE) return true
        if (view.javaClass != BakeView::class.java) return false
        val group = view as BakeView
        if (hasOwnSemantics(group)) return false
        for (i in 0 until group.childCount) {
            if (!isInert(group.getChildAt(i))) return false
        }
        return true
    }

    /** Removes the inert views that [BakeView.addChildrenForAccessibility] added from [from] on. */
    fun dropInert(children: MutableList<View>, from: Int) {
        var write = from
        for (read in from until children.size) {
            val child = children[read]
            if (!isInert(child)) children[write++] = child
        }
        while (children.size > write) children.removeAt(children.size - 1)
    }

    private fun hasOwnSemantics(view: BakeView): Boolean =
        view.importantForAccessibility == View.IMPORTANT_FOR_ACCESSIBILITY_YES ||
            view.isImportantForAccessibility ||
            // A host delegate carries ARIA state (expanded, selected, disabled, value) even with no role.
            view.hasAccessibilityDelegate ||
            !view.contentDescription.isNullOrEmpty() ||
            view.tag != null ||
            view.isClickable ||
            view.isLongClickable ||
            view.isFocusable ||
            view.isContextClickable ||
            view.accessibilityLiveRegion != View.ACCESSIBILITY_LIVE_REGION_NONE ||
            !view.accessibilityPaneTitle.isNullOrEmpty() ||
            (Build.VERSION.SDK_INT >= 30 && !view.stateDescription.isNullOrEmpty())
}
