package com.bakenative

import android.graphics.Matrix
import android.view.View

internal fun computeViewDocumentRectDp(
    v: View,
    pageScrollView: View,
    pageLoc: IntArray,
    pageScrollX: Int,
    pageScrollY: Int,
    density: Float,
    tmpLoc: IntArray = IntArray(2),
): DoubleArray {
    val w = v.width.toFloat()
    val h = v.height.toFloat()
    val m = Matrix()
    var cur: View? = v
    var reachedPage = false
    while (cur != null) {
        if (cur === pageScrollView) {
            reachedPage = true
            break
        }
        val anim = BakeStickyHelper.activeAnimationMatrix(cur) ?: cur.animationMatrix
        if (anim != null && !anim.isIdentity) {
            m.postConcat(anim)
        }
        val vm = cur.matrix
        if (vm != null && !vm.isIdentity) {
            m.postConcat(vm)
        }
        val parent = cur.parent as? View
        val sx = parent?.scrollX ?: 0
        val sy = parent?.scrollY ?: 0
        m.postTranslate((cur.left - sx).toFloat(), (cur.top - sy).toFloat())
        cur = parent
    }
    if (reachedPage) {
        m.postTranslate(pageScrollX.toFloat(), pageScrollY.toFloat())
        val pts = floatArrayOf(0f, 0f, w, 0f, 0f, h, w, h)
        m.mapPoints(pts)
        return computeTransformedBoundingBoxDp(pts, density)
    }
    // Fallback for views outside `pageScrollView` (e.g. modal Dialog windows): align the view's
    // transformed 4 corners with `getLocationOnScreen` (which reports the transformed (0,0) corner).
    v.getLocationOnScreen(tmpLoc)
    val originDocX = (tmpLoc[0] - pageLoc[0] + pageScrollX).toFloat()
    val originDocY = (tmpLoc[1] - pageLoc[1] + pageScrollY).toFloat()
    val anim = BakeStickyHelper.activeAnimationMatrix(v) ?: v.animationMatrix
    val vm = v.matrix
    val hasAnim = anim != null && !anim.isIdentity
    val hasVm = vm != null && !vm.isIdentity
    if (!hasAnim && !hasVm) {
        return doubleArrayOf(
            originDocX.toDouble() / density,
            originDocY.toDouble() / density,
            w.toDouble() / density,
            h.toDouble() / density,
        )
    }
    val pts = floatArrayOf(0f, 0f, w, 0f, 0f, h, w, h)
    if (hasAnim) anim!!.mapPoints(pts)
    if (hasVm) vm!!.mapPoints(pts)
    return computeTransformedBoundingBoxDp(pts, density, offsetX = originDocX - pts[0], offsetY = originDocY - pts[1])
}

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
    val pageLoc = IntArray(2)
    pageScrollView.getLocationOnScreen(pageLoc)
    val pageScrollX = pageScrollView.scrollX
    val pageScrollY = pageScrollView.scrollY
    val tmpLoc = IntArray(2)
    return enrichLayoutDumpJson(raw) { ptr, textPtr ->
        val v = jniViewForNode(h, ptr)
        if (v == null || !v.isAttachedToWindow) {
            null
        } else {
            val rect = computeViewDocumentRectDp(v, pageScrollView, pageLoc, pageScrollX, pageScrollY, density, tmpLoc)
            val tv = (v as? BakeText)
                ?: if (textPtr != 0L && textPtr != ptr) jniViewForNode(h, textPtr) as? BakeText else null
            DumpNodeViewMetrics(
                rectDp = rect,
                onScreen = v.visibility == View.VISIBLE && v.width > 0 && v.height > 0,
                dumpLineCount = tv?.dumpLineCount(),
                dumpFontFamily = tv?.dumpFontFamily(),
            )
        }
    }
}
