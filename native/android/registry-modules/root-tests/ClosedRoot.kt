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

/** Calls [method] as the root's JavaScript does. */
internal fun BakeNativeRootView.call(module: String, method: String, vararg args: Any?) {
    Class.forName("com.bakenative.BakeViewHostModulesKt").declaredMethods
        .single { it.name == "invokeModuleWithReqId" }
        .apply { isAccessible = true }
        .invoke(null, member("getHost"), 1, module, method, args.toList())
}

/** What a development reload tells the modules, without the native library that empties the root. */
internal fun BakeNativeRootView.reloadModules() {
    val modules = member("getInstalledModules")
    modules.javaClass.getDeclaredMethod("releaseAll").apply { isAccessible = true }.invoke(modules)
}

/** Kotlin adds the build's name to an internal getter. */
private fun BakeNativeRootView.member(getter: String): Any =
    BakeNativeRootView::class.java.declaredMethods
        .single { it.name.substringBefore('$') == getter && it.parameterCount == 0 }
        .apply { isAccessible = true }
        .invoke(this)!!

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
