package com.bakenative

import android.content.Context
import android.view.View
import android.view.ViewGroup
import java.util.WeakHashMap
import kotlin.math.roundToInt

/** Tracks views currently hoisted into a host overlay or modal container so commit tree sync does not pull them back into clipping ancestors. */
internal object BakeHoistedOverlays {
    // The value is the core index that the view got while it was hoisted, or NOT_MOVED.
    private val hoisted = WeakHashMap<View, Int>()
    const val NOT_MOVED = -1

    fun isHoisted(view: View): Boolean = hoisted.isNotEmpty() && hoisted.containsKey(view)

    fun setHoisted(view: View, active: Boolean) {
        if (active) {
            if (!hoisted.containsKey(view)) hoisted[view] = NOT_MOVED
        } else {
            if (hoisted.isNotEmpty()) hoisted.remove(view)
        }
    }

    /** The core moved a hoisted view among its siblings: it goes back to [index] when it closes. */
    fun move(view: View, index: Int) {
        hoisted[view] = index
    }

    fun movedIndex(view: View): Int = hoisted[view] ?: NOT_MOVED
}

/** Pre-allocated reusable slot for core-resolved overlay metadata (0 B per steady-state commit). */
internal class ResolvedOverlaySlot {
    var view: Any? = null
    var xDp: Float = 0f
    var yDp: Float = 0f
    var wDp: Float = 0f
    var hDp: Float = 0f
    var isModal: Boolean = false
    var explicitLayer: Boolean = false
    var trapFocus: Boolean = false

    /** The core's `in_window`: a modal or a layer above one, so it is shown in the modal's window. */
    var inWindow: Boolean = false

    fun set(
        view: Any,
        xDp: Float,
        yDp: Float,
        wDp: Float,
        hDp: Float,
        isModal: Boolean,
        explicitLayer: Boolean,
        trapFocus: Boolean,
        inWindow: Boolean = isModal,
    ) {
        this.view = view
        this.xDp = xDp
        this.yDp = yDp
        this.wDp = wDp
        this.hDp = hDp
        this.isModal = isModal
        this.explicitLayer = explicitLayer
        this.trapFocus = trapFocus
        this.inWindow = inWindow
    }

    fun clearView() {
        view = null
    }
}

/** Releases view references in reusable scratch slots from [fromIndex] onward (0 B allocated). */
internal fun clearTrailingOverlaySlots(scratch: ArrayList<ResolvedOverlaySlot>, fromIndex: Int) {
    for (i in fromIndex until scratch.size) {
        val slot = scratch[i]
        if (slot.view != null) slot.view = null
    }
}

internal class HoistedOverlayRecord(
    val view: Any,
    val origParent: Any?,
    val origIndex: Int,
    val prevImportantForA11y: Int,
    var xDp: Float,
    var yDp: Float,
    var wDp: Float,
    var hDp: Float,
    var isModal: Boolean,
    var explicitLayer: Boolean,
    var trapFocus: Boolean,
    var appliedA11y: Int = prevImportantForA11y,
    var appliedFrameL: Int = Int.MIN_VALUE,
    var appliedFrameT: Int = Int.MIN_VALUE,
    var appliedFrameR: Int = Int.MIN_VALUE,
    var appliedFrameB: Int = Int.MIN_VALUE,
) {
    val androidView: View get() = view as View
    val androidOrigParent: ViewGroup? get() = origParent as? ViewGroup
}

/**
 * Pure, zero-allocation host operations contract for [reconcileOverlaySlice].
 * Production passes [AndroidOverlayHostOps]; unit tests pass an allocation/layout spy.
 */
internal interface OverlayHostOps {
    fun parentOf(view: Any): Any?
    fun indexOfChild(parent: Any, child: Any): Int
    fun childCount(container: Any): Int
    fun childAt(container: Any, index: Int): Any?
    fun removeFromParent(parent: Any, child: Any)
    fun addChild(container: Any, child: Any)
    fun addChildAt(container: Any, child: Any, index: Int)
    fun bringToFront(child: Any)
    fun setHoisted(view: Any, active: Boolean)
    fun movedIndex(view: Any): Int = BakeHoistedOverlays.NOT_MOVED
    fun clearStickyOffset(view: Any)
    fun getA11y(view: Any): Int
    fun setA11y(view: Any, value: Int)
    fun applyFrame(view: Any, isModal: Boolean, xDp: Float, yDp: Float, wDp: Float, hDp: Float, density: Float, rec: HoistedOverlayRecord)
    fun reapplyFrameOnRestore(view: Any)
    fun disableLightDismiss(view: Any)
    fun frameMatches(view: Any, isModal: Boolean, l: Int, t: Int, r: Int, b: Int, rec: HoistedOverlayRecord): Boolean
}

internal object AndroidOverlayHostOps : OverlayHostOps {
    override fun parentOf(view: Any): Any? = (view as View).parent
    override fun indexOfChild(parent: Any, child: Any): Int = (parent as ViewGroup).indexOfChild(child as View)
    override fun childCount(container: Any): Int = (container as ViewGroup).childCount
    override fun childAt(container: Any, index: Int): Any? = (container as ViewGroup).getChildAt(index)
    override fun removeFromParent(parent: Any, child: Any) {
        (parent as ViewGroup).removeView(child as View)
    }
    override fun addChild(container: Any, child: Any) {
        (container as ViewGroup).addView(child as View)
    }
    override fun addChildAt(container: Any, child: Any, index: Int) {
        val g = container as ViewGroup
        g.addView(child as View, index.coerceIn(0, g.childCount))
    }
    override fun bringToFront(child: Any) {
        (child as View).bringToFront()
    }
    override fun setHoisted(view: Any, active: Boolean) {
        BakeHoistedOverlays.setHoisted(view as View, active)
    }
    override fun movedIndex(view: Any): Int = BakeHoistedOverlays.movedIndex(view as View)
    override fun clearStickyOffset(view: Any) {
        BakeStickyHelper.clearStickyOffset(view as View)
    }
    override fun getA11y(view: Any): Int = (view as View).importantForAccessibility
    override fun setA11y(view: Any, value: Int) {
        val v = view as View
        if (v.importantForAccessibility != value) {
            v.importantForAccessibility = value
        }
    }
    override fun applyFrame(
        view: Any,
        isModal: Boolean,
        xDp: Float,
        yDp: Float,
        wDp: Float,
        hDp: Float,
        density: Float,
        rec: HoistedOverlayRecord,
    ) {
        val v = view as View
        val l = (xDp * density).roundToInt()
        val t = (yDp * density).roundToInt()
        val r = ((xDp + wDp) * density).roundToInt()
        val b = ((yDp + hDp) * density).roundToInt()
        if (isModal) {
            if (rec.appliedFrameL != l || rec.appliedFrameT != t || rec.appliedFrameR != r || rec.appliedFrameB != b) {
                (v as? BakeView)?.reapplyLastFrame()
                rec.appliedFrameL = l
                rec.appliedFrameT = t
                rec.appliedFrameR = r
                rec.appliedFrameB = b
            }
        } else {
            if (rec.appliedFrameL != l || rec.appliedFrameT != t || rec.appliedFrameR != r || rec.appliedFrameB != b ||
                v.left != l || v.top != t || v.right != r || v.bottom != b
            ) {
                applyOverlayViewportFrame(v, xDp, yDp, wDp, hDp, density)
                rec.appliedFrameL = l
                rec.appliedFrameT = t
                rec.appliedFrameR = r
                rec.appliedFrameB = b
            }
        }
    }
    override fun reapplyFrameOnRestore(view: Any) {
        (view as? BakeView)?.reapplyLastFrame()
    }
    override fun disableLightDismiss(view: Any) {
        val mv = view as? BakeModalView ?: return
        if (mv.lightDismissEnabled) mv.lightDismissEnabled = false
    }
    override fun frameMatches(view: Any, isModal: Boolean, l: Int, t: Int, r: Int, b: Int, rec: HoistedOverlayRecord): Boolean {
        if (rec.appliedFrameL != l || rec.appliedFrameT != t || rec.appliedFrameR != r || rec.appliedFrameB != b) {
            return false
        }
        if (isModal) return true
        val v = view as View
        return v.left == l && v.top == t && v.right == r && v.bottom == b
    }
}

/**
 * Checks whether [records] already matches `entries[start until end]` in-place (count, views,
 * order inside [container] starting at [baseChildIndex], frames, and flags). Zero allocations.
 */
internal fun isOverlaySliceUnchanged(
    entries: ArrayList<ResolvedOverlaySlot>,
    start: Int,
    end: Int,
    container: Any,
    baseChildIndex: Int,
    records: ArrayList<HoistedOverlayRecord>,
    density: Float,
    ops: OverlayHostOps,
): Boolean {
    val len = end - start
    if (records.size != len) return false
    if (ops.childCount(container) < baseChildIndex + len) return false
    for (i in 0 until len) {
        val e = entries[start + i]
        val r = records[i]
        val v = e.view ?: return false
        if (r.view !== v) return false
        if (ops.parentOf(v) !== container) return false
        if (ops.childAt(container, baseChildIndex + i) !== v) return false
        if (r.xDp != e.xDp || r.yDp != e.yDp || r.wDp != e.wDp || r.hDp != e.hDp) return false
        if (r.isModal != e.isModal || r.explicitLayer != e.explicitLayer || r.trapFocus != e.trapFocus) return false
        val l = (e.xDp * density).roundToInt()
        val t = (e.yDp * density).roundToInt()
        val rr = ((e.xDp + e.wDp) * density).roundToInt()
        val b = ((e.yDp + e.hDp) * density).roundToInt()
        if (!ops.frameMatches(v, e.isModal, l, t, rr, b, r)) return false
    }
    return true
}

/**
 * Reconciles `entries[start until end]` into [container] in exact core stack order using only
 * pre-allocated scratch buffers (0 B in steady state, 0 redundant reparent/bringToFront/a11y calls).
 * Returns `false` when the slice was completely unchanged and no host mutation was performed.
 */
internal fun reconcileOverlaySlice(
    entries: ArrayList<ResolvedOverlaySlot>,
    start: Int,
    end: Int,
    container: Any,
    baseChildIndex: Int,
    records: ArrayList<HoistedOverlayRecord>,
    retainedScratch: ArrayList<HoistedOverlayRecord>,
    density: Float,
    ops: OverlayHostOps,
    a11yHideValue: Int = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS,
): Boolean {
    if (isOverlaySliceUnchanged(entries, start, end, container, baseChildIndex, records, density, ops)) {
        return false
    }
    val len = end - start
    retainedScratch.clear()
    try {
        for (i in 0 until records.size) {
            val rec = records[i]
            var kept = false
            for (j in start until end) {
                if (entries[j].view === rec.view) {
                    kept = true
                    break
                }
            }
            if (kept) {
                retainedScratch.add(rec)
            } else {
                restoreSingleHoistedOverlay(rec, container, ops)
            }
        }
        records.clear()
        for (i in 0 until len) {
            val e = entries[start + i]
            val v = e.view ?: continue
            var rec: HoistedOverlayRecord? = null
            for (k in 0 until retainedScratch.size) {
                if (retainedScratch[k].view === v) {
                    rec = retainedScratch[k]
                    break
                }
            }
            if (rec == null) {
                val prevParent = ops.parentOf(v)
                val prevIdx = if (prevParent != null) ops.indexOfChild(prevParent, v) else -1
                val prevA11y = ops.getA11y(v)
                rec = HoistedOverlayRecord(
                    view = v,
                    origParent = prevParent,
                    origIndex = prevIdx,
                    prevImportantForA11y = prevA11y,
                    xDp = e.xDp,
                    yDp = e.yDp,
                    wDp = e.wDp,
                    hDp = e.hDp,
                    isModal = e.isModal,
                    explicitLayer = e.explicitLayer,
                    trapFocus = e.trapFocus,
                    appliedA11y = prevA11y,
                )
            } else {
                rec.xDp = e.xDp
                rec.yDp = e.yDp
                rec.wDp = e.wDp
                rec.hDp = e.hDp
                rec.isModal = e.isModal
                rec.explicitLayer = e.explicitLayer
                rec.trapFocus = e.trapFocus
            }
            ops.disableLightDismiss(v)
            ops.setHoisted(v, true)
            ops.clearStickyOffset(v)
            val curParent = ops.parentOf(v)
            if (curParent !== container) {
                if (curParent != null) ops.removeFromParent(curParent, v)
                ops.addChild(container, v)
            }
            records.add(rec)
        }
    } finally {
        retainedScratch.clear()
    }

    // Reorder ONLY starting from the first slot whose child in container does not match core order.
    var firstMismatch = records.size
    for (i in 0 until records.size) {
        if (ops.childAt(container, baseChildIndex + i) !== records[i].view) {
            firstMismatch = i
            break
        }
    }
    for (i in firstMismatch until records.size) {
        ops.bringToFront(records[i].view)
    }

    // Apply accessibility scoping only where the value changed.
    var topTrapIdx = -1
    for (i in records.size - 1 downTo 0) {
        val r = records[i]
        if (r.trapFocus || r.isModal) {
            topTrapIdx = i
            break
        }
    }
    for (i in 0 until records.size) {
        val r = records[i]
        val desiredA11y = if (topTrapIdx >= 0 && i < topTrapIdx) a11yHideValue else r.prevImportantForA11y
        if (r.appliedA11y != desiredA11y) {
            ops.setA11y(r.view, desiredA11y)
            r.appliedA11y = desiredA11y
        }
        ops.applyFrame(r.view, r.isModal, r.xDp, r.yDp, r.wDp, r.hDp, density, r)
    }
    return true
}

internal fun restoreHoistedOverlayList(
    records: ArrayList<HoistedOverlayRecord>,
    container: Any?,
    ops: OverlayHostOps = AndroidOverlayHostOps,
) {
    while (records.isNotEmpty()) {
        val rec = records.removeAt(records.size - 1)
        restoreSingleHoistedOverlay(rec, container, ops)
    }
}

internal fun restoreSingleHoistedOverlay(
    rec: HoistedOverlayRecord,
    container: Any?,
    ops: OverlayHostOps = AndroidOverlayHostOps,
) {
    val v = rec.view
    val movedIndex = ops.movedIndex(v)
    ops.setHoisted(v, false)
    if (rec.appliedA11y != rec.prevImportantForA11y) {
        ops.setA11y(v, rec.prevImportantForA11y)
        rec.appliedA11y = rec.prevImportantForA11y
    }
    if (container != null && ops.parentOf(v) === container) {
        ops.removeFromParent(container, v)
        val origParent = rec.origParent
        if (origParent != null && ops.parentOf(v) == null) {
            ops.addChildAt(origParent, v, if (movedIndex >= 0) movedIndex else rec.origIndex)
            ops.reapplyFrameOnRestore(v)
        }
    }
}

/**
 * Unclipped viewport-pinned overlay host added directly to [BakeNativeRootView] above
 * [BakeNativeRootView.pageScrollView]. Hoists every open `<Overlay>` that lies below the modals out
 * of `overflow: hidden` / transformed ancestors in exact core stack order.
 */
internal class BakeInlineOverlayContainer(
    context: Context,
    private val density: Float,
    private val entries: ArrayList<HoistedOverlayRecord>,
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
        for (i in 0 until entries.size) {
            val entry = entries[i]
            applyOverlayViewportFrame(entry.androidView, entry.xDp, entry.yDp, entry.wDp, entry.hDp, density)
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

/**
 * Reconciles the non-empty core overlay stack across inline overlays and the modal Dialog window.
 * Always dismisses any stale legacy sheet Dialog when `openSheetView == null` before adopting
 * overlay views so an empty full-screen Dialog window cannot remain stacked over the Activity.
 */
internal fun BakeNativeRootView.applyActiveOverlayStack(
    entries: ArrayList<ResolvedOverlaySlot>,
    activeCount: Int,
    useModalDialog: Boolean,
    backdropArgb: Int,
    openSheetView: View?,
) {
    var inlineEnd = 0
    while (inlineEnd < activeCount && !(useModalDialog && entries[inlineEnd].inWindow)) inlineEnd++
    val focused = focusThatChangesWindow(entries, activeCount, inlineEnd)
    if (focused == null) {
        placeOverlayStack(entries, inlineEnd, activeCount, useModalDialog, backdropArgb, openSheetView)
    } else {
        keepFocus(focused) {
            placeOverlayStack(entries, inlineEnd, activeCount, useModalDialog, backdropArgb, openSheetView)
        }
    }
}

/** A layer that went below an open modal goes to its own parent first, so the card's container remembers that one. */
private fun BakeNativeRootView.releaseLoweredLayers(entries: ArrayList<ResolvedOverlaySlot>, inlineEnd: Int) {
    val records = modalState.hoistedModals
    for (i in 0 until inlineEnd) {
        for (j in records.size - 1 downTo 0) {
            if (records[j].view !== entries[i].view) continue
            restoreSingleHoistedOverlay(records.removeAt(j), modalState.container)
        }
    }
}

private fun BakeNativeRootView.placeOverlayStack(
    entries: ArrayList<ResolvedOverlaySlot>,
    inlineEnd: Int,
    activeCount: Int,
    useModalDialog: Boolean,
    backdropArgb: Int,
    openSheetView: View?,
) {
    if (!useModalDialog && (modalState.dialog != null || modalState.hoistedModals.isNotEmpty())) {
        // Restore views leaving the modal dialog to their DOM parents before inlineContainer adopts them.
        dismissModalDialog(clearNativeViewport = nativeHandle != 0L)
    }
    if ((sheetState.dialog != null || sheetState.hoistedView != null) && openSheetView == null) {
        dismissSheetDialog(notifyJs = false)
    }
    if (useModalDialog) {
        removeDecorOuterScrim()
        releaseLoweredLayers(entries, inlineEnd)
    }
    syncInlineOverlays(entries, 0, inlineEnd)
    if (useModalDialog && inlineEnd < activeCount) {
        presentOrUpdateModalDialog(entries, inlineEnd, activeCount, backdropArgb)
    }
}
