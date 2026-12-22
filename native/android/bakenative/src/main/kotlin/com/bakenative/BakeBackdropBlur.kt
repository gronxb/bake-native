package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.Window
import java.nio.ByteBuffer
import java.util.Collections
import java.util.IdentityHashMap
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Asynchronous OS window capture hook backed by [PixelCopy.request] (`minSdk` 29+).
 * Injectable so unit tests can simulate hardware-bitmap host views and count captures.
 */
internal typealias WindowPixelCopyFn = (
    window: Window,
    srcRect: Rect,
    dest: Bitmap,
    onFinished: (Int) -> Unit,
) -> Unit

internal fun defaultWindowPixelCopy(
    window: Window,
    srcRect: Rect,
    dest: Bitmap,
    onFinished: (Int) -> Unit,
) {
    val handler = Handler(Looper.getMainLooper())
    try {
        PixelCopy.request(window, srcRect, dest, { copyResult ->
            onFinished(copyResult)
        }, handler)
    } catch (_: Throwable) {
        onFinished(PixelCopy.ERROR_UNKNOWN)
    }
}

/** Runs [action] once the window of [decor] shows a frame drawn after this call. */
internal typealias AfterWindowFrameFn = (decor: View, action: () -> Unit) -> Unit

/**
 * [PixelCopy] reads the window's last committed frame, which can be older than a page change that is
 * only invalidated so far. Copying it then would keep the old page in the blur with nothing left to
 * replace it, so the copy waits for the commit of a frame drawn from now on.
 */
internal fun defaultAfterWindowFrame(decor: View, action: () -> Unit) {
    if (!decor.isAttachedToWindow || !decor.isHardwareAccelerated) {
        action()
        return
    }
    val handler = Handler(Looper.getMainLooper())
    decor.viewTreeObserver.registerFrameCommitCallback { handler.post { action() } }
    decor.invalidate()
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
    internal var inFlightWindowCopy: Boolean = false
    internal var lastCapturedGeneration: Long = -1L
    internal var lastCapturedCap: Rect? = null
    internal var lastCapturedSigmaPx: Float = -1f
    private val drawPaint = Paint()

    val hasBitmap: Boolean
        get() = bitmap != null

    fun matchesWindowCapture(generation: Long, cap: Rect, sigmaPx: Float): Boolean =
        hasBitmap &&
            lastCapturedGeneration == generation &&
            lastCapturedCap == cap &&
            lastCapturedSigmaPx == sigmaPx

    fun recordWindowCapture(generation: Long, cap: Rect, sigmaPx: Float) {
        lastCapturedGeneration = generation
        lastCapturedCap = Rect(cap)
        lastCapturedSigmaPx = sigmaPx
    }

    fun update(bmp: Bitmap, offsetXPx: Float, offsetYPx: Float) {
        this.bitmap = bmp
        this.offsetXPx = offsetXPx
        this.offsetYPx = offsetYPx
    }

    fun clearBitmap() {
        bitmap = null
        offsetXPx = 0f
        offsetYPx = 0f
        lastCapturedGeneration = -1L
        lastCapturedCap = null
        lastCapturedSigmaPx = -1f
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
 * Skipping foreground views in `draw` / `dispatchDraw` avoids mutating `View.visibility` during
 * `dispatchDraw`, which would otherwise trigger synchronous `clearFocus()`, JS `blur` dispatch,
 * touch cancellation, or mid-traversal `DecorView` mutations.
 */
internal object BackdropCaptureSuppression {
    private var hidden: Set<View>? = null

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

internal fun isDescendantOf(view: View, ancestor: ViewGroup): Boolean {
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
    overlayContainer: ViewGroup? = null,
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

    val canvas = Canvas(bmp)
    val hidden = collectForegroundViewsForBackdrop(target, snapshotRoot)
    BackdropCaptureSuppression.withHidden(hidden) {
        val save = canvas.save()
        canvas.translate(-cap.left.toFloat(), -cap.top.toFloat())
        snapshotRoot.draw(canvas)
        canvas.restoreToCount(save)
    }
    if (overlayContainer != null && overlayContainer !== snapshotRoot) {
        val hiddenOverlay = collectForegroundViewsForBackdrop(target, overlayContainer)
        val oLoc = IntArray(2)
        val rLoc = IntArray(2)
        overlayContainer.getLocationOnScreen(oLoc)
        snapshotRoot.getLocationOnScreen(rLoc)
        val ox = (oLoc[0] - rLoc[0]).toFloat()
        val oy = (oLoc[1] - rLoc[1]).toFloat()
        BackdropCaptureSuppression.withHidden(hiddenOverlay) {
            val save = canvas.save()
            canvas.translate(ox - cap.left.toFloat(), oy - cap.top.toFloat())
            overlayContainer.draw(canvas)
            canvas.restoreToCount(save)
        }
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

/**
 * Captures the backdrop behind a window-scoped overlay ([target] in a `<Modal>` or `<BottomSheet>`)
 * from the host Activity [window] using [PixelCopy.request] (`minSdk` 29+) so host views using
 * `Bitmap.Config.HARDWARE`, `SurfaceView`, Maps, or Video never crash software `Canvas` rendering.
 *
 * Keeps the previous blurred bitmap intact until the asynchronous copy finishes, and performs zero
 * repeated captures when [sceneGeneration], capture bounds, and blur sigma are unchanged. A scene
 * that changes during a copy is not captured here: [onCopyFinished] lets the caller refresh again.
 * The copy starts after [afterWindowFrame], so it shows at least [sceneGeneration].
 * Returns `true` when a new window capture was started.
 */
internal fun refreshWindowBackdropBlur(
    target: BakeView,
    window: Window,
    fallbackBgArgb: Int,
    density: Float,
    sceneGeneration: Long,
    overlayContainer: ViewGroup? = null,
    pixelCopyFn: WindowPixelCopyFn = ::defaultWindowPixelCopy,
    afterWindowFrame: AfterWindowFrameFn = ::defaultAfterWindowFrame,
    onCopyFinished: () -> Unit = {},
    blurFn: (ByteBuffer, Int, Int, Float) -> Unit,
): Boolean {
    val state = target.backdropBlur ?: return false
    val sigmaPx = computeBackdropBlurSigmaPx(state.radiusDp, density)
    if (sigmaPx <= 0f || target.visibility != View.VISIBLE || target.alpha <= 0.01f) {
        val hadBitmap = state.hasBitmap
        state.clearBitmap()
        if (hadBitmap) target.invalidate()
        return false
    }
    val decor = window.decorView as? ViewGroup ?: return false
    val rectInRoot = rectInSnapshotRoot(target, decor)
    val cap = rectInRoot?.let { computeBackdropCaptureBounds(it, decor.width, decor.height) }
    if (rectInRoot == null || cap == null) {
        val hadBitmap = state.hasBitmap
        state.clearBitmap()
        if (hadBitmap) target.invalidate()
        return false
    }
    if (state.inFlightWindowCopy || state.matchesWindowCapture(sceneGeneration, cap, sigmaPx)) {
        return false
    }
    val cw = cap.width()
    val ch = cap.height()
    val staging = Bitmap.createBitmap(cw, ch, Bitmap.Config.ARGB_8888)
    state.inFlightWindowCopy = true
    val offsetX = (cap.left - rectInRoot.left).toFloat()
    val offsetY = (cap.top - rectInRoot.top).toFloat()
    val finish = finish@{ copyResult: Int ->
        state.inFlightWindowCopy = false
        if (target.backdropBlur !== state || !target.isAttachedToWindow) {
            return@finish
        }
        if (copyResult != PixelCopy.SUCCESS) {
            // Keep the previous blurred bitmap intact; never fall back to decorView.draw(softwareCanvas).
            onCopyFinished()
            return@finish
        }
        val canvas = Canvas(staging)
        // A SurfaceView is a transparent hole in the window's own surface: show the page color there.
        val fallback = if (((fallbackBgArgb ushr 24) and 0xFF) > 0) fallbackBgArgb else 0xFFFFFFFF.toInt()
        canvas.drawColor(fallback, PorterDuff.Mode.DST_OVER)
        if (overlayContainer != null && overlayContainer !== decor) {
            val hiddenOverlay = collectForegroundViewsForBackdrop(target, overlayContainer)
            val oLoc = IntArray(2)
            val rLoc = IntArray(2)
            overlayContainer.getLocationOnScreen(oLoc)
            decor.getLocationOnScreen(rLoc)
            val ox = (oLoc[0] - rLoc[0]).toFloat()
            val oy = (oLoc[1] - rLoc[1]).toFloat()
            BackdropCaptureSuppression.withHidden(hiddenOverlay) {
                val save = canvas.save()
                canvas.translate(ox - cap.left.toFloat(), oy - cap.top.toFloat())
                try {
                    overlayContainer.draw(canvas)
                } catch (_: IllegalArgumentException) {
                    // An app's own native view behind the target drew a hardware bitmap. The window
                    // capture stays; what that layer had not drawn yet is missing from the blur.
                }
                canvas.restoreToCount(save)
            }
        }
        val buf = ByteBuffer.allocateDirect(cw * ch * 4)
        staging.copyPixelsToBuffer(buf)
        blurFn(buf, cw, ch, sigmaPx)
        buf.rewind()
        staging.copyPixelsFromBuffer(buf)
        state.update(bmp = staging, offsetXPx = offsetX, offsetYPx = offsetY)
        state.recordWindowCapture(sceneGeneration, cap, sigmaPx)
        target.invalidate()
        onCopyFinished()
    }
    afterWindowFrame(decor) { pixelCopyFn(window, cap, staging, finish) }
    return true
}
