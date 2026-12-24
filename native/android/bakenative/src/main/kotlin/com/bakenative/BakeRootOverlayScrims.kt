package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.graphics.Region
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import com.bakenative.newer.Insets30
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
        val own = if (child is BakeView && child.hasBackground) child else null
        val plain = if (own == null) child.background as? ColorDrawable else null
        if (own != null || plain != null) {
            val bgArgb = if (own != null) own.backgroundArgb else plain!!.color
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
    var onOuterBandTap: (() -> Unit)? = null
    private var downInOuterBand = false
    private val tap = BakeTapGesture(ViewConfiguration.get(context).scaledTouchSlop.toFloat())

    fun update(
        argb: Int,
        cutoutL: Int,
        cutoutT: Int,
        cutoutR: Int,
        cutoutB: Int,
        onTap: (() -> Unit)?,
    ) {
        val changed = scrimArgb != argb ||
            cutoutRect.left != cutoutL ||
            cutoutRect.top != cutoutT ||
            cutoutRect.right != cutoutR ||
            cutoutRect.bottom != cutoutB
        scrimArgb = argb
        cutoutRect.set(cutoutL, cutoutT, cutoutR, cutoutB)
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
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (visibility != VISIBLE) return false
        val x = event.x.roundToInt()
        val y = event.y.roundToInt()
        val insideRoot = !cutoutRect.isEmpty && cutoutRect.contains(x, y)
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

internal fun BakeNativeRootView.scheduleDecorOuterScrimSync() {
    if (decorOuterScrimSyncPosted) return
    decorOuterScrimSyncPosted = true
    post {
        decorOuterScrimSyncPosted = false
        syncDecorOuterScrim()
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

/** The part of the Activity's content that system bars and cutouts leave free, in [decor]'s pixels. */
private fun BakeNativeRootView.areaFreeOfBars(decor: ViewGroup, decorLoc: IntArray, rootB: Int): Rect {
    val free = Rect(0, 0, decor.width, decor.height)
    decor.rootWindowInsets?.let { insets ->
        val (top, right, bar, left) = extractSafeAreaInsetsPx(insets, insets)
        // Before API 30 the system inset includes the keyboard.
        @Suppress("DEPRECATION")
        val keyboard = if (Build.VERSION.SDK_INT >= 30) Insets30.imeBottom(insets) else insets.systemWindowInsetBottom
        free.set(left, top, decor.width - right, bottomFreeOfBars(decor.height, bar, keyboard, rootB))
    }
    // An action bar is above the content. The content itself may reach under the system bars.
    val content = hostActivity()?.findViewById<View>(android.R.id.content) ?: return free
    if (content.width <= 0 || content.height <= 0) return free
    val at = IntArray(2)
    content.getLocationInWindow(at)
    val left = at[0] - decorLoc[0]
    val top = at[1] - decorLoc[1]
    if (!free.intersect(left, top, left + content.width, top + content.height)) free.setEmpty()
    return free
}

internal fun BakeNativeRootView.syncDecorOuterScrim(motionActive: Boolean? = null) {
    if (fitsContent || modalState.dialog != null || sheetState.dialog != null ||
        !isAttachedToWindow || width <= 0 || height <= 0
    ) {
        removeDecorOuterScrim()
        return
    }
    val h = nativeHandle
    val allowFadingZero = motionActive ?: (h != 0L && jniHasActiveMotion(h))
    // Each commit comes here. `takeIf` on an Int would make an object of it.
    val vpW = if (pageScrollView.width > 0) pageScrollView.width else width
    val vpH = if (pageScrollView.height > 0) pageScrollView.height else height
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
    val free = areaFreeOfBars(decor, decorLoc, rb)
    if (!shouldPaintOuterScrim(
            rl, rt, rr, rb, decor.width, decor.height, free.left, free.top, free.right, free.bottom,
        )
    ) {
        removeDecorOuterScrim()
        return
    }
    val outer = decorOuterScrimView ?: BakeDecorOuterScrimView(decor.context).also { v ->
        v.translationZ = 1000f * density
        v.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        decorOuterScrimView = v
    }
    outer.update(fixedMatch.argb, rl, rt, rr, rb) { synthesizeTapOnFixedScrim(fixedMatch.view) }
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
