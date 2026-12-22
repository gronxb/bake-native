package com.bakenative

import android.content.Context
import android.view.View
import android.view.ViewGroup
import java.util.WeakHashMap
import kotlin.math.roundToInt

/** Tracks views currently hoisted into a host overlay or modal container so commit tree sync does not pull them back into clipping ancestors. */
internal object BakeHoistedOverlays {
    private val hoisted = WeakHashMap<View, Boolean>()

    fun isHoisted(view: View): Boolean = hoisted.isNotEmpty() && hoisted[view] == true

    fun setHoisted(view: View, active: Boolean) {
        if (active) hoisted[view] = true else hoisted.remove(view)
    }
}

internal data class ResolvedAndroidOverlay(
    val view: View,
    val xDp: Float,
    val yDp: Float,
    val wDp: Float,
    val hDp: Float,
    val isModal: Boolean,
    val explicitLayer: Boolean,
    val trapFocus: Boolean,
)

internal class HoistedAndroidOverlay(
    val view: View,
    val origParent: ViewGroup?,
    val origIndex: Int,
    val prevImportantForA11y: Int,
    var xDp: Float,
    var yDp: Float,
    var wDp: Float,
    var hDp: Float,
    var isModal: Boolean,
)

/**
 * Unclipped viewport-pinned overlay host added directly to [BakeNativeRootView] above
 * [BakeNativeRootView.pageScrollView]. Hoists every page-level open `<Overlay>` (and the full
 * stack when a floating layer sits above a modal) out of `overflow: hidden` / transformed
 * ancestors in exact core stack order.
 */
internal class BakeInlineOverlayContainer(
    context: Context,
    private val density: Float,
    private val entriesProvider: () -> List<HoistedAndroidOverlay>,
) : BakeView(context) {
    init {
        clipChildren = false
        clipToPadding = false
        translationZ = 900f * density
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(
            MeasureSpec.getSize(widthMeasureSpec),
            MeasureSpec.getSize(heightMeasureSpec),
        )
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        for (entry in entriesProvider()) {
            applyOverlayViewportFrame(entry.view, entry.xDp, entry.yDp, entry.wDp, entry.hDp, density)
        }
    }
}

internal fun applyOverlayViewportFrame(
    view: View,
    xDp: Float,
    yDp: Float,
    wDp: Float,
    hDp: Float,
    density: Float,
) {
    val l = (xDp * density).roundToInt()
    val t = (yDp * density).roundToInt()
    val r = ((xDp + wDp) * density).roundToInt()
    val b = ((yDp + hDp) * density).roundToInt()
    if (view is BakeFramedView) {
        view.applyFrame(l, t, r, b)
    } else {
        view.layout(l, t, r, b)
    }
}

internal fun restoreHoistedOverlayList(
    records: MutableList<HoistedAndroidOverlay>,
    container: ViewGroup?,
) {
    if (records.isEmpty()) return
    val existing = records.toList()
    records.clear()
    for (rec in existing.asReversed()) {
        restoreSingleHoistedOverlay(rec, container)
    }
}

internal fun restoreSingleHoistedOverlay(rec: HoistedAndroidOverlay, container: ViewGroup?) {
    val v = rec.view
    BakeHoistedOverlays.setHoisted(v, false)
    v.importantForAccessibility = rec.prevImportantForA11y
    if (container != null && v.parent === container) {
        container.removeView(v)
        val origParent = rec.origParent
        if (origParent != null && v.parent == null) {
            val safeIdx = rec.origIndex.coerceIn(0, origParent.childCount)
            origParent.addView(v, safeIdx)
            (v as? BakeView)?.reapplyLastFrame()
        }
    }
}

internal fun reconcileAndroidHoisted(
    desired: List<ResolvedAndroidOverlay>,
    container: ViewGroup,
    records: MutableList<HoistedAndroidOverlay>,
) {
    val desiredViews = desired.map { it.view }.toSet()
    val retained = HashMap<View, HoistedAndroidOverlay>(records.size)
    for (rec in records) {
        if (rec.view in desiredViews) {
            retained[rec.view] = rec
        } else {
            restoreSingleHoistedOverlay(rec, container)
        }
    }
    records.clear()
    for (entry in desired) {
        val v = entry.view
        val rec = retained[v] ?: run {
            val prevParent = v.parent as? ViewGroup
            val prevIdx = prevParent?.indexOfChild(v) ?: -1
            HoistedAndroidOverlay(
                view = v,
                origParent = prevParent,
                origIndex = prevIdx,
                prevImportantForA11y = v.importantForAccessibility,
                xDp = entry.xDp,
                yDp = entry.yDp,
                wDp = entry.wDp,
                hDp = entry.hDp,
                isModal = entry.isModal,
            )
        }
        rec.xDp = entry.xDp
        rec.yDp = entry.yDp
        rec.wDp = entry.wDp
        rec.hDp = entry.hDp
        rec.isModal = entry.isModal
        BakeHoistedOverlays.setHoisted(v, true)
        BakeStickyHelper.clearStickyOffset(v)
        if (v.parent !== container) {
            (v.parent as? ViewGroup)?.removeView(v)
            container.addView(v)
        }
        v.bringToFront()
        records.add(rec)
    }
}

internal fun applyStackedOverlayA11y(
    entries: List<ResolvedAndroidOverlay>,
    records: List<HoistedAndroidOverlay>,
) {
    val topTrapIdx = entries.indexOfLast { it.trapFocus || it.isModal }
    for (i in entries.indices) {
        val v = entries[i].view
        val prev = records.getOrNull(i)?.prevImportantForA11y ?: View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        v.importantForAccessibility = if (topTrapIdx >= 0 && i < topTrapIdx) {
            View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        } else {
            prev
        }
    }
}
