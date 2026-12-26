package com.bakenative

import android.app.Activity
import android.widget.FrameLayout

/**
 * A page that JavaScript opens and removes (#547), in a root that is smaller than the window and not at its corner.
 * Hermes counts its collections, and an idle page makes none. On the main thread.
 */
internal class MemoryPage(activity: Activity) {
    private val told = ArrayList<Int>()
    private val root = BakeNativeRootView(activity)

    init {
        val window = FrameLayout(activity)
        activity.setContentView(window)
        val dp = activity.resources.displayMetrics.density
        val size = FrameLayout.LayoutParams((280 * dp).toInt(), (300 * dp).toInt())
        size.leftMargin = (24 * dp).toInt()
        size.topMargin = (120 * dp).toInt()
        window.addView(root, size)
        root.registerModule("Notes") { _, args -> told += args.first().toString().toDouble().toInt(); null }
        root.loadBundle(null, APP.toByteArray(), 280f, 300f)
        root.hydrate()
    }

    fun open() = root.sendEvent("open")

    fun remove() = root.sendEvent("remove")

    fun collections(): Int {
        told.clear()
        root.sendEvent("count")
        return told.single()
    }

    fun close() = root.destroy()

    companion object {
        /** The log of both tests. */
        const val TAG = "BakeMemoryWarning"
        private val APP = """
            var b = __bn, root = b.root(), page = null;
            globalThis.__bnHostEvent = function (name) {
              if (name === "open") {
                page = b.create(0);
                b.attr(page, "style", "width: 280px; height: 300px; background-color: #0a84ff");
                for (var i = 0; i < 100; i++) b.insert(page, b.create(0), null);
                b.insert(root, page, null);
                b.commit();
              } else if (name === "remove") {
                b.remove(root, page);
                page = null;
                b.commit();
              } else if (name === "count") {
                b.invokeModule("Notes", "tell", [HermesInternal.getInstrumentedStats().js_numGCs]);
              }
            };
            b.commit();
        """.trimIndent()
    }
}
