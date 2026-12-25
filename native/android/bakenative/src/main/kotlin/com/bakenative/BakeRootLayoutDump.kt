package com.bakenative

import android.view.View
import android.view.ViewGroup

internal fun BakeNativeRootView.scrollContainerForTestImpl(testId: String?, xDp: Float, yDp: Float): FloatArray? {
    val targetView: View = if (testId.isNullOrEmpty() || testId == "root") {
        pageScrollView
    } else {
        transitionSource(testId) ?: return null
    }
    val result: FloatArray = when (targetView) {
        is BakeScroll -> {
            targetView.scrollToDp(xDp, yDp, animated = false)
            floatArrayOf(targetView.scrollX.toFloat() / density, targetView.scrollY.toFloat() / density)
        }
        is BakeRecyclerList -> {
            targetView.scrollToDp(xDp, yDp, animated = false)
            val (sx, sy) = targetView.currentScrollOffsetDp()
            floatArrayOf(sx, sy)
        }
        else -> return null
    }
    val h = nativeHandle
    if (h != 0L && viewportWDp > 0f && viewportHDp > 0f) {
        jniCommit(h, viewportWDp, viewportHDp, density)
        onAfterNativeMutation()
    }
    return result
}

internal fun BakeNativeRootView.layoutDumpJsonImpl(): String {
    val h = nativeHandle
    if (h == 0L) return "{\"nodes\":[]}"
    val raw = jniLayoutDumpJson(h) ?: return "{\"nodes\":[]}"
    return enrichLayoutDumpJson(raw) { ptr, textPtr ->
        val v = jniViewForNode(h, ptr)
        if (v == null || !v.isAttachedToWindow) {
            null
        } else {
            val tv = v.bakeText
                ?: if (textPtr != 0L && textPtr != ptr) jniViewForNode(h, textPtr)?.bakeText else null
            val ownText = tv?.takeIf { v.bakeText != null || holdsOneText(v) }
            DumpNodeViewMetrics(
                onScreen = v.visibility == View.VISIBLE && v.width > 0 && v.height > 0,
                dumpFontFamily = tv?.dumpFontFamily(),
                drawnLines = if (v is BakeTextInput) v.drawnLines() else ownText?.drawnLines(),
                coreLines = ownText?.drawsCoreLines() == true,
            )
        }
    }
}

/** The core counts the text of all runs of a box together. With several text views no single one has that count. */
private fun holdsOneText(v: View): Boolean =
    v is ViewGroup && (0 until v.childCount).count { v.getChildAt(it).bakeText != null } == 1
