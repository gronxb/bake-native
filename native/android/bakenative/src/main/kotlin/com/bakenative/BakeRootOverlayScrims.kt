package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Region
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import kotlin.math.roundToInt

internal data class FixedScrimMatch(val view: View, val argb: Int)

internal fun findFixedFullViewportScrim(
    container: ViewGroup,
    vpW: Int,
    vpH: Int,
    depth: Int = 0,
    insideFixed: Boolean = false,
    inheritedAlpha: Float = 1f,
    allowZeroAlpha: Boolean = false,
): FixedScrimMatch? {
    if (depth > 3 || vpW <= 1 || vpH <= 1) return null
    for (i in container.childCount - 1 downTo 0) {
        val child = container.getChildAt(i)
        if (child.visibility != View.VISIBLE) continue
        val effAlphaMul = inheritedAlpha * child.alpha
        if (!allowZeroAlpha && effAlphaMul <= 0.01f) continue
        val isFixed = insideFixed || BakeStickyHelper.isFixed(child)
        val bgArgb = (child as? BakeView)?.currentBackgroundArgb()
            ?: (child.background as? ColorDrawable)?.color
        if (bgArgb != null) {
            val matchedArgb = evaluateFixedScrimCandidate(
                childWidth = child.width,
                childHeight = child.height,
                vpW = vpW,
                vpH = vpH,
                isFixed = isFixed,
                bgArgb = bgArgb,
                effAlphaMul = effAlphaMul,
                allowZeroAlpha = allowZeroAlpha,
            )
            if (matchedArgb != null) {
                return FixedScrimMatch(child, matchedArgb)
            }
        }
        if (child is ViewGroup) {
            val nested = findFixedFullViewportScrim(
                child,
                vpW,
                vpH,
                depth + 1,
                isFixed,
                effAlphaMul,
                allowZeroAlpha,
            )
            if (nested != null) return nested
        }
    }
    return null
}

internal class BakeDecorOuterScrimView(context: Context) : View(context) {
    var scrimArgb: Int = 0
        private set
    val cutoutRect = Rect()
    /** The band below the page under a bottom sheet (`bottomBandBelow`), painted the sheet's
     *  background; empty when there is none. */
    val sheetBandRect = Rect()
    var sheetBandArgb: Int = 0
        private set
    var onOuterBandTap: (() -> Unit)? = null
    private var downInOuterBand = false
    private val tap = BakeTapGesture(ViewConfiguration.get(context).scaledTouchSlop.toFloat())

    fun update(
        argb: Int,
        cutoutL: Int,
        cutoutT: Int,
        cutoutR: Int,
        cutoutB: Int,
        band: IntArray? = null,
        bandArgb: Int = 0,
        onTap: (() -> Unit)?,
    ) {
        val bandArgbNow = if (band == null) 0 else bandArgb
        val changed = scrimArgb != argb || sheetBandArgb != bandArgbNow ||
            (band == null) != sheetBandRect.isEmpty ||
            (band != null && (sheetBandRect.left != band[0] || sheetBandRect.top != band[1] ||
                sheetBandRect.right != band[2] || sheetBandRect.bottom != band[3])) ||
            cutoutRect.left != cutoutL ||
            cutoutRect.top != cutoutT ||
            cutoutRect.right != cutoutR ||
            cutoutRect.bottom != cutoutB
        scrimArgb = argb
        cutoutRect.set(cutoutL, cutoutT, cutoutR, cutoutB)
        if (band == null) sheetBandRect.setEmpty() else sheetBandRect.set(band[0], band[1], band[2], band[3])
        sheetBandArgb = bandArgbNow
        onOuterBandTap = onTap
        if (changed) {
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (((scrimArgb ushr 24) and 0xFF) == 0) return
        if (!cutoutRect.isEmpty) {
            val save = canvas.save()
            if (Build.VERSION.SDK_INT >= 26) {
                canvas.clipOutRect(cutoutRect)
            } else {
                @Suppress("DEPRECATION")
                canvas.clipRect(cutoutRect, Region.Op.DIFFERENCE)
            }
            canvas.drawColor(scrimArgb)
            canvas.restoreToCount(save)
        } else {
            canvas.drawColor(scrimArgb)
        }
        if (!sheetBandRect.isEmpty && ((sheetBandArgb ushr 24) and 0xFF) != 0) {
            val save = canvas.save()
            canvas.clipRect(sheetBandRect)
            canvas.drawColor(sheetBandArgb)
            canvas.restoreToCount(save)
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (visibility != VISIBLE) return false
        val x = event.x.roundToInt()
        val y = event.y.roundToInt()
        // The band under a sheet is the sheet's: a touch there does not light-dismiss it.
        val insideRoot = (!cutoutRect.isEmpty && cutoutRect.contains(x, y)) ||
            (!sheetBandRect.isEmpty && sheetBandRect.contains(x, y))
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (insideRoot) {
                    downInOuterBand = false
                    return false
                }
                downInOuterBand = true
                tap.down(event.rawX, event.rawY)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (downInOuterBand) tap.move(event.rawX, event.rawY)
                return downInOuterBand
            }
            MotionEvent.ACTION_UP -> {
                val wasOutside = downInOuterBand
                downInOuterBand = false
                // A tap closes; a drag on the band (a scroll attempt) does not, as on the web.
                if (wasOutside && !insideRoot && !tap.move(event.rawX, event.rawY)) {
                    onOuterBandTap?.invoke()
                }
                return wasOutside
            }
            MotionEvent.ACTION_CANCEL -> {
                downInOuterBand = false
                return true
            }
        }
        return false
    }
}

internal class BakeOverlayScrimView(
    context: Context,
    private val rootViewProvider: () -> View,
    private val onDismissFromScrim: () -> Unit,
) : View(context) {
    private var backdropArgb: Int = 0
    private var overlayView: View? = null
    private val tmpRect = RectF()
    private val tmpPath = Path()
    private val tmpRadii = FloatArray(8)
    private var downOutsideOverlay = false
    private val tap = BakeTapGesture(ViewConfiguration.get(context).scaledTouchSlop.toFloat())

    fun update(argb: Int, topOverlay: View?) {
        val visible = ((argb ushr 24) and 0xFF) != 0
        val changed = backdropArgb != argb || overlayView !== topOverlay ||
            (visibility == VISIBLE) != visible
        backdropArgb = argb
        overlayView = topOverlay
        visibility = if (visible) VISIBLE else GONE
        if (visible) {
            bringToFront()
            invalidate()
        } else if (changed) {
            invalidate()
        }
    }

    private fun computeRectInRoot(target: View, out: RectF): Boolean {
        if (target.visibility != VISIBLE || target.width <= 0 || target.height <= 0) return false
        var rx = 0f
        var ry = 0f
        var cur: View? = target
        val root: View = rootViewProvider()
        while (cur != null && cur !== root) {
            rx += cur.x
            ry += cur.y
            val p = cur.parent as? View ?: return false
            rx -= p.scrollX
            ry -= p.scrollY
            cur = p
        }
        if (cur !== root) return false
        out.set(rx, ry, rx + target.width, ry + target.height)
        return true
    }

    private fun isFullViewportTransparentWrapper(v: View, rect: RectF): Boolean {
        if (v !is ViewGroup || v.childCount == 0 || width <= 0 || height <= 0) return false
        if (rect.width() < width * 0.95f || rect.height() < height * 0.95f) return false
        val bg = (v as? BakeView)?.currentBackgroundArgb()
        return bg == null || ((bg ushr 24) and 0xFF) == 0
    }

    private fun isInsideOverlay(x: Float, y: Float): Boolean {
        val top = overlayView ?: return false
        if (!computeRectInRoot(top, tmpRect)) return false
        if (isFullViewportTransparentWrapper(top, tmpRect)) {
            val vg = top as ViewGroup
            for (i in 0 until vg.childCount) {
                val c = vg.getChildAt(i)
                if (computeRectInRoot(c, tmpRect) && tmpRect.contains(x, y)) {
                    return true
                }
            }
            return false
        }
        return tmpRect.contains(x, y)
    }

    private fun addCutoutPath(target: View, rect: RectF) {
        val bn = target as? BakeView
        if (bn != null && bn.copyCornerRadii(tmpRadii)) {
            tmpPath.addRoundRect(rect, tmpRadii, Path.Direction.CW)
        } else {
            tmpPath.addRect(rect, Path.Direction.CW)
        }
    }

    override fun onDraw(canvas: Canvas) {
        if (((backdropArgb ushr 24) and 0xFF) == 0) return
        val top = overlayView
        if (top != null && computeRectInRoot(top, tmpRect)) {
            tmpPath.reset()
            if (isFullViewportTransparentWrapper(top, tmpRect)) {
                val vg = top as ViewGroup
                for (i in 0 until vg.childCount) {
                    val c = vg.getChildAt(i)
                    if (computeRectInRoot(c, tmpRect)) {
                        addCutoutPath(c, tmpRect)
                    }
                }
            } else {
                addCutoutPath(top, tmpRect)
            }
            if (!tmpPath.isEmpty) {
                val save = canvas.save()
                if (Build.VERSION.SDK_INT >= 26) {
                    canvas.clipOutPath(tmpPath)
                } else {
                    @Suppress("DEPRECATION")
                    canvas.clipPath(tmpPath, Region.Op.DIFFERENCE)
                }
                canvas.drawColor(backdropArgb)
                canvas.restoreToCount(save)
                return
            }
        }
        canvas.drawColor(backdropArgb)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (visibility != VISIBLE) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                if (isInsideOverlay(event.x, event.y)) {
                    downOutsideOverlay = false
                    return false
                }
                downOutsideOverlay = true
                tap.down(event.rawX, event.rawY)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (downOutsideOverlay) tap.move(event.rawX, event.rawY)
                return downOutsideOverlay
            }
            MotionEvent.ACTION_UP -> {
                val wasOutside = downOutsideOverlay
                downOutsideOverlay = false
                // A tap on the scrim light-dismisses; a drag on it (a scroll attempt) does
                // not: on the web a touch that travels past the slop is no click.
                if (wasOutside && !isInsideOverlay(event.x, event.y) && !tap.move(event.rawX, event.rawY)) {
                    onDismissFromScrim()
                }
                return wasOutside
            }
            MotionEvent.ACTION_CANCEL -> {
                downOutsideOverlay = false
                return true
            }
        }
        return false
    }
}

internal fun BakeNativeRootView.scheduleDecorOuterScrimSync() {
    if (decorOuterScrimSyncPosted) return
    decorOuterScrimSyncPosted = true
    post {
        decorOuterScrimSyncPosted = false
        syncDecorOuterScrim(lastOverlayBackdropArgb)
    }
}

internal fun BakeNativeRootView.removeDecorOuterScrim() {
    val outer = decorOuterScrimView ?: return
    decorOuterScrimView = null
    outer.onOuterBandTap = null
    outer.update(0, 0, 0, 0, 0, onTap = null)
    val parent = outer.parent as? ViewGroup ?: return
    if (parent.isInLayout || isDispatchingDraw || capturingBackdropBlur) {
        parent.post {
            if (outer !== decorOuterScrimView && outer.parent === parent) {
                parent.removeView(outer)
            }
        }
    } else {
        parent.removeView(outer)
    }
}

/** The band below the page (decor px, `bottomBandBelow`) that the open popover carries its
 *  opaque background through, and that background: the popover, or the first box down its
 *  single-child chain that paints one, when it sits on the page's bottom edge (a bottom sheet). */
private fun BakeNativeRootView.bottomSheetBand(decor: View, rootL: Int, rootR: Int, rootB: Int): Pair<IntArray, Int>? {
    val h = nativeHandle
    if (h == 0L) return null
    var v: View? = jniTopOverlayView(h) ?: return null
    val decorLoc = IntArray(2)
    val loc = IntArray(2)
    decor.getLocationInWindow(decorLoc)
    var depth = 0
    while (v != null && depth < 4) {
        val bg = (v as? BakeView)?.currentBackgroundArgb()
        if (bg != null && ((bg ushr 24) and 0xFF) == 0xFF && v.width > 0 && v.height > 0) {
            v.getLocationInWindow(loc)
            val l = loc[0] - decorLoc[0]
            val b = loc[1] - decorLoc[1] + v.height
            val band = bottomBandBelow(rootL, rootR, rootB, decor.height, l, l + v.width, b) ?: return null
            return band to bg
        }
        v = (v as? ViewGroup)?.takeIf { it.childCount == 1 }?.getChildAt(0)
        depth++
    }
    return null
}

private fun BakeNativeRootView.synthesizeTapOnFixedScrim(target: View) {
    if (!target.isAttachedToWindow || target.visibility != View.VISIBLE) return
    val tx = if (target.width > 2) 1f else 0f
    val ty = if (target.height > 2) 1f else 0f
    val now = SystemClock.uptimeMillis()
    val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, tx, ty, 0)
    val up = MotionEvent.obtain(now, now + 16L, MotionEvent.ACTION_UP, tx, ty, 0)
    try {
        val handledDown = target.dispatchTouchEvent(down)
        val handledUp = if (target.isAttachedToWindow) target.dispatchTouchEvent(up) else handledDown
        if (!handledDown && !handledUp) {
            if (target.isClickable) {
                target.performClick()
            } else {
                pageScrollView.dispatchTouchEvent(down)
                if (pageScrollView.isAttachedToWindow) {
                    pageScrollView.dispatchTouchEvent(up)
                }
            }
        }
    } finally {
        down.recycle()
        up.recycle()
    }
}

internal fun BakeNativeRootView.syncDecorOuterScrim(backdropArgb: Int, motionActive: Boolean? = null) {
    if (fitsContent || modalState.dialog != null || sheetState.dialog != null ||
        !isAttachedToWindow || width <= 0 || height <= 0
    ) {
        removeDecorOuterScrim()
        return
    }
    val popoverActive = ((backdropArgb ushr 24) and 0xFF) != 0 && scrimView.visibility == View.VISIBLE
    val scrimArgb: Int
    val onTap: () -> Unit
    if (popoverActive) {
        scrimArgb = backdropArgb
        onTap = { dismissTopOverlayFromScrim() }
    } else {
        val h = nativeHandle
        val allowFadingZero = motionActive ?: (h != 0L && jniHasActiveMotion(h))
        val vpW = pageScrollView.width.takeIf { it > 0 } ?: width
        val vpH = pageScrollView.height.takeIf { it > 0 } ?: height
        val fixedMatch = findFixedFullViewportScrim(
            pageScrollView,
            vpW,
            vpH,
            allowZeroAlpha = allowFadingZero,
        )
        if (fixedMatch == null) {
            removeDecorOuterScrim()
            return
        }
        scrimArgb = fixedMatch.argb
        val fixedTarget = fixedMatch.view
        onTap = { synthesizeTapOnFixedScrim(fixedTarget) }
    }
    val decor = hostActivity()?.window?.decorView as? ViewGroup
    if (decor == null || decor.width <= 0 || decor.height <= 0) {
        removeDecorOuterScrim()
        return
    }
    val decorLoc = IntArray(2)
    val rootLoc = IntArray(2)
    decor.getLocationInWindow(decorLoc)
    getLocationInWindow(rootLoc)
    val rl = rootLoc[0] - decorLoc[0]
    val rt = rootLoc[1] - decorLoc[1]
    val rr = rl + width
    val rb = rt + height
    if (!shouldPaintOuterScrim(rl, rt, rr, rb, decor.width, decor.height)) {
        removeDecorOuterScrim()
        return
    }
    val outer = decorOuterScrimView ?: BakeDecorOuterScrimView(decor.context).also { v ->
        v.translationZ = 1000f * density
        v.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        decorOuterScrimView = v
    }
    val sheet = if (popoverActive) bottomSheetBand(decor, rl, rr, rb) else null
    outer.update(scrimArgb, rl, rt, rr, rb, sheet?.first, sheet?.second ?: 0, onTap)
    val needsAttach = outer.parent !== decor
    val needsReorder = !needsAttach && decor.getChildAt(decor.childCount - 1) !== outer
    if (needsAttach || needsReorder) {
        if (decor.isInLayout || isDispatchingDraw || capturingBackdropBlur) {
            scheduleDecorOuterScrimSync()
            return
        }
        if (needsAttach) {
            (outer.parent as? ViewGroup)?.removeView(outer)
            decor.addView(
                outer,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        if (decor.getChildAt(decor.childCount - 1) !== outer) {
            outer.bringToFront()
        }
    }
}

internal fun BakeNativeRootView.dismissTopOverlayFromScrim() {
    val h = nativeHandle
    if (h == 0L || jniTopOverlayIsModal(h)) return
    val topView = jniTopOverlayView(h)
    if (jniDismissTopOverlay(h)) overlayDismissed(h, topView)
}

/** After the top overlay (drawn by `topView`) closed: the page hears it, and the screen commits. */
internal fun BakeNativeRootView.overlayDismissed(h: Long, topView: View?) {
    val dispatchedToView = if (topView != null) host.dispatchDismissForView(topView) else false
    if (!dispatchedToView) {
        jniDispatchEvent(h, 0L, "closerequest", 0.0, null)
    }
    if (viewportWDp > 0f && viewportHDp > 0f) {
        jniCommit(h, viewportWDp, viewportHDp, density)
    }
    onAfterNativeMutation()
}
