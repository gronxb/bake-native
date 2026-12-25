package com.bakenative

import android.view.View
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/**
 * The part of the core that knows the open modal and the open sheet. The root asks after each commit and
 * closes a dialog that the core does not know, so a test opens and closes them here.
 */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
open class ShadowRootWithModal : ShadowViewGroup() {
    @Implementation
    fun nativeOpenSheetView(handle: Long): View? = sheet

    @Implementation
    fun nativeOverlayCount(handle: Long): Int = if (modal != null) 1 else 0

    @Implementation
    fun nativeOverlayViewAt(handle: Long, index: Int, outMeta: FloatArray): View? {
        // x, y, width, height (dp), modal, explicit layer, traps focus, in the modal's window
        floatArrayOf(0f, 0f, 200f, 100f, 1f, 0f, 1f, 1f).copyInto(outMeta)
        return modal
    }

    @Implementation
    fun nativePageBackgroundArgb(handle: Long): Int = pageBackground

    companion object {
        /** The colour of the page, as the core tells it. */
        var pageBackground = 0
        var modal: View? = null
            private set
        private var sheet: View? = null

        /** [view] is the open modal of [root] from now on, or no modal is open. */
        fun show(root: BakeNativeRootView, view: View?) {
            modal = view
            root.syncOverlayAndScrollLock()
        }

        /** [view] is the open sheet of [root] from now on, or no sheet is open. */
        fun showSheet(root: BakeNativeRootView, view: View?) {
            sheet = view
            root.syncOverlayAndScrollLock()
        }

        fun reset() {
            modal = null
            sheet = null
            pageBackground = 0
        }
    }
}
