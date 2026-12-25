package com.bakenative

import android.view.View
import org.json.JSONArray
import org.json.JSONObject

// For the parity5 test host only. build.gradle.kts leaves this folder out of the runtime AAR.

/**
 * [BakeNativeRootView.layoutDumpJson], and what a Modal or a sheet shows in a window of its own:
 * `inPresentedWindow` on each of its nodes, whose rects start at that window's corner, and
 * `presented`: that window's size and the root's place in it, in dp.
 */
fun BakeNativeRootView.parityLayoutDumpJson(): String {
    val enriched = JSONObject(layoutDumpJson())
    val raw = jniLayoutDumpJson(nativeHandle) ?: return enriched.toString()
    markPresented(this, JSONObject(raw).getJSONArray("nodes"), enriched) { jniViewForNode(nativeHandle, it) }
    return enriched.toString()
}

/** The windows that a Modal or a sheet of this root has of its own. */
fun BakeNativeRootView.presentedWindows(): Set<View> {
    val nodes = JSONObject(jniLayoutDumpJson(nativeHandle) ?: return emptySet()).getJSONArray("nodes")
    return (0 until nodes.length())
        .mapNotNull { jniViewForNode(nativeHandle, nodes.getJSONObject(it).optLong("node_ptr")) }
        .filter { it.isAttachedToWindow && it.rootView !== rootView }
        .mapTo(LinkedHashSet()) { it.rootView }
}

/** [raw] are the core's nodes, still with their pointers; [dump] has the same nodes in the same order. */
internal fun markPresented(root: View, raw: JSONArray, dump: JSONObject, viewOf: (Long) -> View?) {
    val nodes = dump.getJSONArray("nodes")
    check(raw.length() == nodes.length()) { "${raw.length()} nodes in the core, ${nodes.length()} in the dump" }
    val windows = LinkedHashSet<View>()
    val presented = HashSet<String>()
    for (i in 0 until raw.length()) {
        val node = nodes.getJSONObject(i)
        val path = node.getString("path")
        check(raw.getJSONObject(i).getString("path") == path) { "node $i is not $path in the core" }
        val view = viewOf(raw.getJSONObject(i).optLong("node_ptr"))?.takeIf { it.isAttachedToWindow }
        // A node without a view of its own, such as a run of text, is where its parent is.
        val inside = if (view == null) path.substringBeforeLast('/', "") in presented else view.rootView !== root.rootView
        if (!inside) continue
        presented += path
        view?.let { windows += it.rootView }
        node.put("inPresentedWindow", true)
    }
    if (windows.isEmpty()) return
    // One origin for all their rects. Two windows would need two.
    val window = windows.singleOrNull() ?: error("the page shows ${windows.size} windows above it")
    val at = IntArray(2).also(window::getLocationOnScreen)
    val rootAt = IntArray(2).also(root::getLocationOnScreen)
    val dp = root.resources.displayMetrics.density.toDouble()
    dump.put(
        "presented",
        JSONObject()
            .put("window", JSONArray(listOf(window.width / dp, window.height / dp)))
            .put("root", JSONArray(listOf((rootAt[0] - at[0]) / dp, (rootAt[1] - at[1]) / dp))),
    )
}
