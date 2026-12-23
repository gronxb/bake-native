package com.bakenative

import java.util.WeakHashMap

// UI thread only. Hermes runtimes cannot count sibling documents themselves.
// Publish before evaluation and on membership changes, never on the commit path.
internal class AppRootBinding<T : Any>(private val publish: (T, Boolean) -> Unit) {
    private val running = WeakHashMap<T, Boolean>()

    fun start(root: T, isAppRoot: Boolean) {
        running[root] = isAppRoot
        refresh()
    }

    fun stop(root: T) {
        if (running.remove(root) != null) refresh()
    }

    /** The map has dropped them by itself. */
    fun rootsWereCollected() = refresh()

    private fun refresh() {
        for ((root, app) in running) publish(root, app && running.size == 1)
    }
}

internal val appRoots = AppRootBinding<BakeNativeRootView> { root, eligible ->
    root.jniSetGlobal(root.nativeHandle, "__bakeHasAppRoot", eligible)
}
