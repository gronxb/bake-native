package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import java.nio.ByteBuffer
import java.util.Collections
import java.util.IdentityHashMap
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Per-view CSS `backdrop-filter: blur(...)` state rendered behind the view's own background
 * (`bg-black/10`, etc.), clipped to its border-box rounded rect.
 */
internal class BakeBackdropBlurState(var radiusDp: Float) {
    var bitmap: Bitmap? = null
        private set
    var offsetXPx: Float = 0f
        private set
    var offsetYPx: Float = 0f
        private set
    private val drawPaint = Paint()

    val hasBitmap: Boolean
        get() = bitmap != null

    fun update(bmp: Bitmap, offsetXPx: Float, offsetYPx: Float) {
        this.bitmap = bmp
        this.offsetXPx = offsetXPx
        this.offsetYPx = offsetYPx
    }

    fun clearBitmap() {
        bitmap = null
        offsetXPx = 0f
        offsetYPx = 0f
    }

    fun draw(canvas: Canvas, box: BakeBoxVisual, w: Float, h: Float) {
        val bmp = bitmap ?: return
        val save = canvas.save()
        box.clipToBounds(canvas, 0f, 0f, w, h)
        canvas.drawBitmap(bmp, offsetXPx, offsetYPx, drawPaint)
        canvas.restoreToCount(save)
    }
}

/** In the answer of a motion tick: something behind a glass changed (`bake_core::doc::MOTION_GLASS_REFRESH`). */
internal const val MOTION_GLASS_REFRESH = 1 shl 30

/** Maximum Gaussian blur sigma in physical pixels, matching `bake-core::paint_effects`. */
internal const val MAX_BACKDROP_BLUR_SIGMA_PX = 64f

/**
 * Resolves the physical-pixel blur sigma capped to [MAX_BACKDROP_BLUR_SIGMA_PX] (64 px),
 * matching `bake_core::paint_effects::blur_premul_rgba_mirror`. Returns `0f` for invalid or
 * negligible radii.
 */
internal fun computeBackdropBlurSigmaPx(radiusDp: Float, density: Float): Float {
    if (!radiusDp.isFinite() || radiusDp <= 0.05f || !density.isFinite() || density <= 0f) {
        return 0f
    }
    return (radiusDp * density).coerceIn(0.1f, MAX_BACKDROP_BLUR_SIGMA_PX)
}

/**
 * Clamps [rectInRoot] strictly to `[0, 0, rootW, rootH]` with zero outward expansion.
 *
 * Per CSS Filter Effects Level 2 / Chromium `SkiaRenderer`, a `backdrop-filter` samples only
 * pixels inside the element's own border box (intersected with the root) and mirrors out-of-
 * bounds blur taps via `SkTileMode::kMirror`. Expanding outside the border box pulls surrounding
 * page pixels (typically white) into the blur kernel and washes out edges.
 */
internal fun computeBackdropCaptureBounds(
    rectInRoot: Rect,
    rootW: Int,
    rootH: Int,
): Rect? {
    if (rootW <= 0 || rootH <= 0 || rectInRoot.width() <= 0 || rectInRoot.height() <= 0) {
        return null
    }
    val l = max(0, rectInRoot.left)
    val t = max(0, rectInRoot.top)
    val r = min(rootW, rectInRoot.right)
    val b = min(rootH, rectInRoot.bottom)
    return if (r > l && b > t) Rect(l, t, r, b) else null
}

/**
 * Draw-time suppression set used while [refreshBackdropBlur] snapshots [snapshotRoot].
 *
 * Skipping foreground views in `draw` / `dispatchDraw` avoids mutating `View.visibility` during
 * `dispatchDraw`, which would otherwise trigger synchronous `clearFocus()`, JS `blur` dispatch,
 * touch cancellation, or mid-traversal `DecorView` mutations.
 */
internal object BackdropCaptureSuppression {
    private var hidden: Set<View>? = null

    /** True while the views behind a blur are drawn into its bitmap. */
    var capturing = false
        private set

    fun isHidden(view: View): Boolean = hidden?.contains(view) == true

    // Let Android dispatch normally except where a foreground child (including a plain
    // Android View) must be omitted. Stable Z sorting preserves index order for ties.
    fun childrenForCapture(parent: ViewGroup): List<View>? {
        val excluded = hidden ?: return null
        if ((0 until parent.childCount).none { parent.getChildAt(it) in excluded }) return null
        return (0 until parent.childCount).mapNotNull { index ->
            val child = parent.getChildAt(index)
            child.takeIf { it !in excluded && (it.visibility == View.VISIBLE || it.animation != null) }
        }.sortedBy { it.z }
    }

    /**
     * Draws a native view into the capture. The capture's canvas is a software one, and Android throws
     * for what needs the GPU there, such as a `Bitmap.Config.HARDWARE` bitmap. The blur then goes
     * without the rest of that view; the frame on screen draws it as always.
     *
     * A view with Compose content is not drawn at all: the error would leave `AndroidComposeView` in
     * the middle of its draw, and it then loses later updates of its own layers on screen.
     */
    inline fun drawNative(canvas: Canvas, child: View, draw: () -> Boolean): Boolean {
        if (holdsCompose(child)) return false
        val save = canvas.save()
        return try {
            draw()
        } catch (_: IllegalArgumentException) {
            false
        } finally {
            canvas.restoreToCount(save)
        }
    }

    fun <T> withHidden(views: Set<View>, block: () -> T): T {
        val prev = hidden
        val wasCapturing = capturing
        hidden = if (views.isEmpty()) null else views
        capturing = true
        return try {
            block()
        } finally {
            hidden = prev
            capturing = wasCapturing
        }
    }
}

/** Compose's base class for its hosts. By name, as this library has no Compose (kept in consumer-rules.pro). */
private val composeHost: Class<*>? = try {
    Class.forName("androidx.compose.ui.platform.AbstractComposeView", false, BakeView::class.java.classLoader)
} catch (_: ClassNotFoundException) {
    null
}

/** Whether drawing [view] draws a Compose host. Stops at each [BakeView], which guards its own children. */
internal fun holdsCompose(view: View): Boolean {
    if (composeHost == null || view.visibility != View.VISIBLE || view is BakeView) return false
    if (composeHost.isInstance(view)) return true
    if (view !is ViewGroup) return false
    for (index in 0 until view.childCount) if (holdsCompose(view.getChildAt(index))) return true
    return false
}

private fun isDescendantOf(view: View, ancestor: ViewGroup): Boolean {
    var cur: View? = view
    while (cur != null) {
        if (cur === ancestor) return true
        cur = cur.parent as? View
    }
    return false
}

/**
 * Collects [target] and any sibling/ancestor branch painting above it strictly inside
 * [snapshotRoot] (higher `z`, or equal `z` with greater child index) so snapshot rendering
 * captures only layers behind [target] without mutating `View.visibility`.
 */
internal fun collectForegroundViewsForBackdrop(
    target: View,
    snapshotRoot: ViewGroup,
): Set<View> {
    if (!isDescendantOf(target, snapshotRoot)) return emptySet()
    val hidden = Collections.newSetFromMap(IdentityHashMap<View, Boolean>())
    var cur: View? = target
    while (cur != null && cur !== snapshotRoot) {
        val parent = cur.parent as? ViewGroup ?: break
        val idx = parent.indexOfChild(cur)
        if (idx >= 0) {
            val nodeZ = cur.z
            for (sibIdx in 0 until parent.childCount) {
                val sib = parent.getChildAt(sibIdx)
                val sibZ = sib.z
                val isForeground = (sib === target) ||
                    (sib !== cur && (sibZ > nodeZ || (sibZ == nodeZ && sibIdx > idx)))
                if (isForeground && sib.visibility == View.VISIBLE) {
                    hidden.add(sib)
                }
            }
        } else if (cur === target && cur.visibility == View.VISIBLE) {
            hidden.add(cur)
        }
        cur = parent
    }
    return hidden
}

private fun rectInSnapshotRoot(target: View, snapshotRoot: ViewGroup): Rect? {
    if (target.width <= 0 || target.height <= 0) return null
    var x = 0f
    var y = 0f
    var cur: View? = target
    var reachedRoot = false
    while (cur != null) {
        if (cur === snapshotRoot) {
            reachedRoot = true
            break
        }
        x += cur.x
        y += cur.y
        val p = cur.parent as? View ?: break
        x -= p.scrollX.toFloat()
        y -= p.scrollY.toFloat()
        cur = p
    }
    if (!reachedRoot) {
        val tLoc = IntArray(2)
        val rLoc = IntArray(2)
        target.getLocationOnScreen(tLoc)
        snapshotRoot.getLocationOnScreen(rLoc)
        x = (tLoc[0] - rLoc[0]).toFloat()
        y = (tLoc[1] - rLoc[1]).toFloat()
    }
    val l = x.roundToInt()
    val t = y.roundToInt()
    return Rect(l, t, l + target.width, t + target.height)
}

/**
 * Captures the backdrop behind [target] from [snapshotRoot], applies Gaussian blur via [blurFn]
 * (`SkTileMode::kMirror` in premultiplied RGBA8), and installs the blurred bitmap onto [target].
 */
internal fun refreshBackdropBlur(
    target: BakeView,
    snapshotRoot: ViewGroup,
    fallbackBgArgb: Int,
    density: Float,
    blurFn: (ByteBuffer, Int, Int, Float) -> Unit,
) {
    val state = target.backdropBlur ?: return
    val radiusDp = state.radiusDp
    val sigmaPx = computeBackdropBlurSigmaPx(radiusDp, density)
    if (sigmaPx <= 0f || target.visibility != View.VISIBLE || target.alpha <= 0.01f) {
        val hadBitmap = state.hasBitmap
        state.clearBitmap()
        if (hadBitmap) target.invalidate()
        return
    }
    val rootW = snapshotRoot.width
    val rootH = snapshotRoot.height
    val rectInRoot = rectInSnapshotRoot(target, snapshotRoot)
    val cap = rectInRoot?.let { computeBackdropCaptureBounds(it, rootW, rootH) }
    if (rectInRoot == null || cap == null) {
        val hadBitmap = state.hasBitmap
        state.clearBitmap()
        if (hadBitmap) target.invalidate()
        return
    }
    val cw = cap.width()
    val ch = cap.height()
    val prev = state.bitmap
    val bmp = if (prev != null && prev.width == cw && prev.height == ch && prev.isMutable) {
        prev
    } else {
        Bitmap.createBitmap(cw, ch, Bitmap.Config.ARGB_8888)
    }
    bmp.eraseColor(if (((fallbackBgArgb ushr 24) and 0xFF) > 0) fallbackBgArgb else 0xFFFFFFFF.toInt())

    val hidden = collectForegroundViewsForBackdrop(target, snapshotRoot)
    BackdropCaptureSuppression.withHidden(hidden) {
        val canvas = Canvas(bmp)
        canvas.translate(-cap.left.toFloat(), -cap.top.toFloat())
        snapshotRoot.draw(canvas)
    }

    val buf = ByteBuffer.allocateDirect(cw * ch * 4)
    bmp.copyPixelsToBuffer(buf)
    blurFn(buf, cw, ch, sigmaPx)
    buf.rewind()
    bmp.copyPixelsFromBuffer(buf)
    state.update(
        bmp = bmp,
        offsetXPx = (cap.left - rectInRoot.left).toFloat(),
        offsetYPx = (cap.top - rectInRoot.top).toFloat(),
    )
    target.invalidate()
}
