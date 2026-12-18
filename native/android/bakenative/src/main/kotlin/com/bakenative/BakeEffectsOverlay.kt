package com.bakenative

import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.text.TextPaint
import android.view.View
import android.view.ViewGroup
import java.nio.ByteBuffer
import java.util.Collections
import java.util.IdentityHashMap
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Offscreen Skia-parity CSS effects & radial/conic gradient bitmap overlay rasterized by
 * `bake_core::paint_effects` (box-shadow outer/multiple/inset, outline, radial/conic gradients,
 * and CSS filter chains).
 */
internal class BakeEffectsOverlay {
    var bitmap: Bitmap? = null
        private set
    var outsetLeftPx: Float = 0f
        private set
    var outsetTopPx: Float = 0f
        private set
    var outsetRightPx: Float = 0f
        private set
    var outsetBottomPx: Float = 0f
        private set
    var suppressChildren: Boolean = false
        private set

    private val drawPaint = Paint()

    val isActive: Boolean
        get() = bitmap != null

    fun update(
        outsetLeftPx: Float,
        outsetTopPx: Float,
        outsetRightPx: Float,
        outsetBottomPx: Float,
        widthPx: Int,
        heightPx: Int,
        rgba: ByteBuffer,
        suppressChildren: Boolean,
    ) {
        val requiredBytes = widthPx.toLong() * heightPx.toLong() * 4L
        if (widthPx <= 0 || heightPx <= 0 || requiredBytes <= 0L || rgba.limit().toLong() < requiredBytes) {
            clear()
            return
        }
        this.outsetLeftPx = outsetLeftPx
        this.outsetTopPx = outsetTopPx
        this.outsetRightPx = outsetRightPx
        this.outsetBottomPx = outsetBottomPx
        this.suppressChildren = suppressChildren
        val prev = bitmap
        val bmp = if (prev != null && prev.width == widthPx && prev.height == heightPx && prev.isMutable) {
            prev
        } else {
            Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
        }
        rgba.rewind()
        bmp.copyPixelsFromBuffer(rgba)
        bitmap = bmp
    }

    fun clear(): Boolean {
        val had = bitmap != null || suppressChildren
        bitmap = null
        outsetLeftPx = 0f
        outsetTopPx = 0f
        outsetRightPx = 0f
        outsetBottomPx = 0f
        suppressChildren = false
        return had
    }

    fun draw(canvas: Canvas) {
        val bmp = bitmap ?: return
        canvas.drawBitmap(bmp, -outsetLeftPx, -outsetTopPx, drawPaint)
    }
}

/** Parsed CSS `text-shadow` layer in device pixels. */
internal data class BakeTextShadow(
    val dxPx: Float,
    val dyPx: Float,
    val blurPx: Float,
    val colorArgb: Int,
)

/**
 * Parses semicolon-delimited `dxDp,dyDp,blurDp,colorArgb` text-shadow layers emitted by
 * `bake-host-android` into device-pixel [BakeTextShadow] records.
 */
internal fun parseBakeTextShadows(spec: String, density: Float): List<BakeTextShadow> {
    if (spec.isEmpty()) return emptyList()
    val out = ArrayList<BakeTextShadow>()
    var start = 0
    val len = spec.length
    while (start < len) {
        val semi = spec.indexOf(';', start).let { if (it < 0) len else it }
        if (semi > start) {
            val part = spec.substring(start, semi)
            val fields = part.split(',')
            if (fields.size == 4) {
                val dx = fields[0].toFloatOrNull()
                val dy = fields[1].toFloatOrNull()
                val blur = fields[2].toFloatOrNull()
                val argb = fields[3].toLongOrNull()?.toInt()
                if (dx != null && dy != null && blur != null && argb != null) {
                    out.add(
                        BakeTextShadow(
                            dxPx = dx * density,
                            dyPx = dy * density,
                            blurPx = (blur.coerceAtLeast(0f)) * density,
                            colorArgb = argb,
                        ),
                    )
                }
            }
        }
        start = semi + 1
    }
    return out
}

/**
 * Draws CSS `text-shadow` layers back-to-front behind foreground text using Skia's Gaussian
 * `BlurMaskFilter` (`sigma = blur / 2`, matching Blink/Skia).
 */
internal fun drawBakeTextShadows(
    canvas: Canvas,
    shadows: List<BakeTextShadow>,
    basePaint: TextPaint,
    shadowPaint: TextPaint,
    drawRun: (Canvas, TextPaint, Float, Float) -> Unit,
) {
    if (shadows.isEmpty()) return
    shadowPaint.set(basePaint)
    shadowPaint.shader = null
    for (i in shadows.size - 1 downTo 0) {
        val s = shadows[i]
        val alpha = (s.colorArgb ushr 24) and 0xFF
        if (alpha == 0) continue
        shadowPaint.color = s.colorArgb
        val sigma = s.blurPx * 0.5f
        shadowPaint.maskFilter = if (sigma > 0.05f) {
            BlurMaskFilter(sigma, BlurMaskFilter.Blur.NORMAL)
        } else {
            null
        }
        drawRun(canvas, shadowPaint, s.dxPx, s.dyPx)
    }
    shadowPaint.maskFilter = null
}

internal fun textShadowSpecsEqual(a: List<BakeTextShadow>, b: List<BakeTextShadow>): Boolean {
    if (a.size != b.size) return false
    for (i in a.indices) {
        val sa = a[i]
        val sb = b[i]
        if (sa.colorArgb != sb.colorArgb ||
            abs(sa.dxPx - sb.dxPx) > 1e-4f ||
            abs(sa.dyPx - sb.dyPx) > 1e-4f ||
            abs(sa.blurPx - sb.blurPx) > 1e-4f
        ) {
            return false
        }
    }
    return true
}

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
 * Skipping foreground views in `draw` / `drawChild` avoids mutating `View.visibility` during
 * `dispatchDraw`, which would otherwise trigger synchronous `clearFocus()`, JS `blur` dispatch,
 * touch cancellation, or mid-traversal `DecorView` mutations.
 */
internal object BackdropCaptureSuppression {
    private var hidden: Set<View>? = null

    fun isHidden(view: View): Boolean = hidden?.contains(view) == true

    fun <T> withHidden(views: Set<View>, block: () -> T): T {
        val prev = hidden
        hidden = if (views.isEmpty()) null else views
        return try {
            block()
        } finally {
            hidden = prev
        }
    }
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
