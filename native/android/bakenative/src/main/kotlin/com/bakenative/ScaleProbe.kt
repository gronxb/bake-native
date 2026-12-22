package com.bakenative

import android.view.ViewGroup
import org.json.JSONObject

// Probe only. No scroll commands on a retained root after the initial seed.
fun BakeNativeRootView.probeScaleOffsets(seed: Boolean): JSONObject {
    val lists = mutableListOf<BakeRecyclerList>()
    fun collect(parent: ViewGroup) {
        for (i in 0 until parent.childCount) {
            when (val child = parent.getChildAt(i)) {
                is BakeRecyclerList -> lists.add(child)
                is ViewGroup -> collect(child)
            }
        }
    }
    collect(pageScrollView)
    check(lists.size == 2)
    val inner = transitionSource("inner") as BakeScroll
    if (seed) {
        scrollContainerForTest(null, 0f, 96f)
        scrollContainerForTest("inner", 0f, 160f)
        lists[0].scrollToDp(0f, 336f)
        lists[1].scrollToDp(0f, 928f)
    }
    return JSONObject()
        .put("rootId", System.identityHashCode(this))
        .put("density", density.toDouble())
        .put("page", (pageScrollView.scrollY / density).toDouble())
        .put("inner", (inner.scrollY / density).toDouble())
        .put("middle", lists[0].currentScrollOffsetDp().second.toDouble())
        .put("end", lists[1].currentScrollOffsetDp().second.toDouble())
        .put("pinned", lists[1].metrics.pinned)
}
