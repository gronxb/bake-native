package com.bakenative

import android.view.View
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowViewGroup

/**
 * The part of the core that knows the open modal. The root asks after each commit and closes a dialog
 * that the core does not know, so a test opens and closes its modal here.
 */
@Implements(BakeNativeRootView::class, isInAndroidSdk = false)
open class ShadowRootWithModal : ShadowViewGroup() {
    @Implementation
    fun nativeHasModal(handle: Long): Boolean = modal != null

    @Implementation
    fun nativeTopModalView(handle: Long): View? = modal

    @Implementation
    fun nativeOverlayCount(handle: Long): Int = if (modal != null) 1 else 0

    @Implementation
    fun nativeOverlayViewAt(handle: Long, index: Int, outMeta: FloatArray): View? {
        // x, y, width, height (dp), modal, explicit layer, traps focus
        floatArrayOf(0f, 0f, 200f, 100f, 1f, 0f, 1f).copyInto(outMeta)
        return modal
    }

    companion object {
        var modal: View? = null
            private set

        /** [view] is the open modal of [root] from now on, or no modal is open. */
        fun show(root: BakeNativeRootView, view: View?) {
            modal = view
            root.syncOverlayAndScrollLock()
        }

        fun reset() {
            modal = null
        }
    }
}
