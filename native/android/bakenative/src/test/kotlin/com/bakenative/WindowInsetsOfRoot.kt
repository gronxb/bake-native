package com.bakenative

import android.view.View
import android.view.WindowInsets
import org.junit.Assert.assertEquals

/** Gives the window of [view] its own insets, which Robolectric leaves empty: `rootWindowInsets` reports them then. */
internal fun setViewRootWindowInsets(view: View, insets: WindowInsets) {
    val attachInfo = View::class.java.getDeclaredField("mAttachInfo").apply { isAccessible = true }.get(view)
    val viewRootImpl = attachInfo.javaClass.getDeclaredField("mViewRootImpl").apply { isAccessible = true }.get(attachInfo)
    val field = viewRootImpl.javaClass.declaredFields.first { it.name == "mLastWindowInsets" || it.name == "mWindowInsets" }
    field.isAccessible = true
    field.set(viewRootImpl, insets)
    assertEquals(insets, view.rootWindowInsets)
}
