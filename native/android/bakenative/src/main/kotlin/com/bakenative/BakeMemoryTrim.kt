package com.bakenative

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import java.util.WeakHashMap

/**
 * Gives each root that needs it a trim when memory is short. A trim collects garbage on the main thread, so each root
 * gets a task of its own, and a root for which the moment is bad is asked again in the next frame.
 *
 * On the main thread. It keeps no root alive.
 */
internal class BakeMemoryTrim<R : Any>(
    private val soon: (Runnable) -> Unit,
    private val nextFrame: (Runnable) -> Unit,
    /** False when the moment is bad (`nativeTrimMemory`). */
    private val trim: (R) -> Boolean,
) {
    /** The roots that wait. True: only as long as nobody sees the root. */
    private val waiting = WeakHashMap<R, Boolean>()
    /** The step that comes next. A step that was replaced does nothing. */
    private var next: Runnable? = null
    private var waitsForFrame = false

    /**
     * A second request before the trim changes nothing, except that a real warning also trims a root that is shown
     * again, and that nothing waits for our own frame callback any more: in the background, or with the screen off, none
     * may come. The task itself comes after the frame when a layout waits, as Android holds back every task until then.
     */
    fun want(root: R, onlyWhileHidden: Boolean) {
        waiting[root] = onlyWhileHidden && waiting[root] != false
        askNow()
    }

    /** The user is back: a pause would be seen now, and nothing is short. */
    fun shown(root: R) {
        if (waiting[root] == true) waiting.remove(root)
    }

    /** Nobody sees a pause now, so a root that waits is asked at once. */
    fun hidden(root: R) {
        if (root in waiting) askNow()
    }

    private fun askNow() {
        if (next == null || waitsForFrame) post(inNextFrame = false)
    }

    private fun post(inNextFrame: Boolean) {
        val task = object : Runnable {
            override fun run() {
                if (next === this) step()
            }
        }
        next = task
        waitsForFrame = inNextFrame
        if (inNextFrame) nextFrame(task) else soon(task)
    }

    private fun step() {
        next = null
        val done = waiting.keys.toList().firstOrNull { trim(it) }
        done?.let { waiting.remove(it) }
        if (waiting.isNotEmpty() && next == null) post(inNextFrame = done == null)
    }
}

/**
 * Hears the system's memory warnings for all roots of the process, from the first open root to the last closed one. An
 * app that opens a root once keeps nothing after `destroy()`. If a root was only forgotten, the next warning finds that
 * out and ends this.
 */
internal class BakeMemoryWarnings(private val roots: () -> Boolean, private val warn: (onlyWhileHidden: Boolean) -> Unit) :
    ComponentCallbacks2 {
    private var app: Context? = null

    fun start(context: Context) {
        if (app != null) return
        // Null while the application itself is being made.
        app = (context.applicationContext ?: return).also { it.registerComponentCallbacks(this) }
    }

    fun stopIfUnused() {
        if (roots()) return
        app?.unregisterComponentCallbacks(this)
        app = null
    }

    /**
     * From 20 on the app is in the background. 15 is the last level before the system ends apps, and a visible app gets
     * it only up to API 33. 5 and 10 come early, and a pause would cost more than it gives.
     */
    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        when {
            level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN -> warn(true)
            level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL -> warn(false)
        }
        stopIfUnused()
    }

    @Deprecated("Android calls it before API 34")
    override fun onLowMemory() = warn(false)

    override fun onConfigurationChanged(newConfig: Configuration) = Unit
}

/** `bake_jsi_trim_memory`: what the user does with the page. */
internal fun trimScreen(visible: Boolean, touched: Boolean, coasting: Boolean): Int = when {
    !visible -> 0
    touched || coasting -> 2
    else -> 1
}
