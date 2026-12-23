package com.bakenative.registrymodules

import android.app.Activity
import android.os.Looper
import android.widget.FrameLayout
import com.bakenative.BakeNativeRootView
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.TimeUnit

/** A root in [activity]'s window, without the native library that a unit test does not have. */
internal fun rootIn(activity: Activity): BakeNativeRootView {
    val skip = BakeNativeRootView::class.java.getDeclaredField("skipNativeInitForTest").apply { isAccessible = true }
    skip.setBoolean(null, true)
    val root = try {
        BakeNativeRootView(activity)
    } finally {
        skip.setBoolean(null, false)
    }
    activity.addContentView(root, FrameLayout.LayoutParams(200, 200))
    return root
}

/** Runs the main thread's work until [done], which another thread may bring about, or for [limitMs]. */
internal fun settles(limitMs: Long = 5_000, done: () -> Boolean): Boolean {
    val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(limitMs)
    while (System.nanoTime() < deadline) {
        shadowOf(Looper.getMainLooper()).idle()
        if (done()) return true
        Thread.sleep(5)
    }
    return false
}
