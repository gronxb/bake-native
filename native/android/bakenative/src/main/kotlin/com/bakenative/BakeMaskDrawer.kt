package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.view.View
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import kotlin.math.roundToInt

/** CSS `mask-image` loader and PorterDuff `DST_IN` compositor for `BakeView` and `BakeText`. */
internal class BakeMaskDrawer {
    private companion object {
        const val MAX_MASK_BITMAP_DIM = 4096
    }

    private val tilePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val dstInPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN)
    }
    private val matrix = Matrix()
    private val dstRect = RectF()

    private var url: String = ""
    private var sizeMode: Int = 0
    private var repeatMode: Int = 3
    private var widthAuto: Boolean = true
    private var heightAuto: Boolean = true
    private var widthPct: Float = 0f
    private var widthPx: Float = 0f
    private var heightPct: Float = 0f
    private var heightPx: Float = 0f
    private var posXPct: Float = 0f
    private var posXPx: Float = 0f
    private var posYPct: Float = 0f
    private var posYPx: Float = 0f
    private var useLuminance: Boolean = false

    private var active: Boolean = false
    private var sourceBitmap: Bitmap? = null
    private var svgXml: String? = null
    private var naturalWDp: Float = 0f
    private var naturalHDp: Float = 0f
    private var isGradientBitmap: Boolean = false

    private var composedMask: Bitmap? = null
    private var composedW: Int = 0
    private var composedH: Int = 0
    private var composedDensity: Float = 0f
    private var loadGeneration: Int = 0
    private var inFlightUrl: String? = null

    val isActive: Boolean get() = active

    fun clear() {
        loadGeneration += 1
        inFlightUrl = null
        active = false
        url = ""
        sourceBitmap = null
        svgXml = null
        naturalWDp = 0f
        naturalHDp = 0f
        isGradientBitmap = false
        invalidateComposed()
    }

    private fun invalidateComposed() {
        composedMask = null
        composedW = 0
        composedH = 0
        composedDensity = 0f
    }

    /** Direct bitmap injection for JVM / Robolectric pixel tests. */
    internal fun applyBitmapForTest(
        bitmap: Bitmap,
        naturalWDp: Float,
        naturalHDp: Float,
        sizeMode: Int = 2,
        repeatMode: Int = 0,
        posXPct: Float = 0.5f,
        posYPct: Float = 0.5f,
        useLuminance: Boolean = false,
    ) {
        loadGeneration += 1
        this.active = true
        this.url = ""
        this.sizeMode = sizeMode
        this.repeatMode = repeatMode
        this.widthAuto = true
        this.heightAuto = true
        this.widthPct = 0f
        this.widthPx = 0f
        this.heightPct = 0f
        this.heightPx = 0f
        this.posXPct = posXPct
        this.posXPx = 0f
        this.posYPct = posYPct
        this.posYPx = 0f
        this.useLuminance = useLuminance
        this.isGradientBitmap = false
        this.svgXml = null
        this.naturalWDp = naturalWDp
        this.naturalHDp = naturalHDp
        this.sourceBitmap = if (useLuminance) convertBitmapLuminanceToAlpha(bitmap) else bitmap
        invalidateComposed()
    }

    fun apply(
        hostView: View,
        url: String,
        sizeMode: Int,
        repeatMode: Int,
        widthAuto: Boolean,
        heightAuto: Boolean,
        widthPct: Float,
        widthPx: Float,
        heightPct: Float,
        heightPx: Float,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        maskMode: Int,
        gradWidth: Int,
        gradHeight: Int,
        gradRgba: ByteBuffer?,
        bundleAssetPrefix: String?,
        bundleDir: File?,
        onUpdated: () -> Unit,
    ) {
        val prevUrl = this.url
        val prevLum = this.useLuminance
        this.sizeMode = sizeMode
        this.repeatMode = repeatMode
        this.widthAuto = widthAuto
        this.heightAuto = heightAuto
        this.widthPct = widthPct
        this.widthPx = widthPx
        this.heightPct = heightPct
        this.heightPx = heightPx
        this.posXPct = posXPct
        this.posXPx = posXPx
        this.posYPct = posYPct
        this.posYPx = posYPx
        this.useLuminance = maskMode != 0
        invalidateComposed()

        if (gradRgba != null && gradWidth > 0 && gradHeight > 0 && gradRgba.remaining() >= gradWidth * gradHeight * 4) {
            loadGeneration += 1
            inFlightUrl = null
            this.active = true
            this.url = ""
            this.svgXml = null
            this.isGradientBitmap = true
            val bytes = ByteArray(gradWidth * gradHeight * 4)
            gradRgba.duplicate().get(bytes)
            val pixels = straightRgbaToMaskArgb(bytes, gradWidth * gradHeight, this.useLuminance)
            val bmp = Bitmap.createBitmap(gradWidth, gradHeight, Bitmap.Config.ARGB_8888)
            bmp.setPixels(pixels, 0, gradWidth, 0, 0, gradWidth, gradHeight)
            val density = hostView.resources.displayMetrics.density.coerceAtLeast(1f)
            this.sourceBitmap = bmp
            this.naturalWDp = gradWidth.toFloat() / density
            this.naturalHDp = gradHeight.toFloat() / density
            onUpdated()
            return
        }

        if (url.isEmpty()) {
            clear()
            onUpdated()
            return
        }

        this.active = true
        this.isGradientBitmap = false
        this.url = url
        if (prevUrl == url && prevLum == this.useLuminance && (sourceBitmap != null || svgXml != null)) {
            onUpdated()
            return
        }
        if (prevUrl == url && inFlightUrl == url) {
            onUpdated()
            return
        }

        val gen = ++loadGeneration
        inFlightUrl = null
        val wantLuminance = this.useLuminance
        val density = hostView.resources.displayMetrics.density.coerceAtLeast(1f)
        val targetW = hostView.width.coerceAtMost(MAX_MASK_BITMAP_DIM)
        val targetH = hostView.height.coerceAtMost(MAX_MASK_BITMAP_DIM)
        val cacheKey = backgroundImageCacheKey(bundleAssetPrefix, bundleDir?.absolutePath, url)
        val cached = BakeImageLoader.bitmapCache.get(cacheKey)
        if (cached != null) {
            val nat = BakeImageLoader.naturalSizeCache[cacheKey]
            svgXml = BakeImageLoader.svgXmlCache.get(cacheKey)
            naturalWDp = nat?.first ?: (cached.width.toFloat() / density)
            naturalHDp = nat?.second ?: (cached.height.toFloat() / density)
            sourceBitmap = if (wantLuminance) convertBitmapLuminanceToAlpha(cached) else cached
            onUpdated()
            return
        }

        sourceBitmap = null
        svgXml = null
        if (url.startsWith("http://") || url.startsWith("https://")) {
            inFlightUrl = url
            BakeImageLoader.pool.execute {
                var conn: HttpURLConnection? = null
                try {
                    conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15_000
                        readTimeout = 15_000
                        instanceFollowRedirects = true
                    }
                    val bytes = conn.inputStream.use { it.readBytes() }
                    val decoded = BakeImageLoader.decodeBytes(bytes, url, targetW, targetH, density, decodeAnimated = false)
                    val bmp = decoded?.bitmap
                    if (decoded != null && bmp != null) {
                        BakeImageLoader.bitmapCache.put(cacheKey, bmp)
                        decoded.svgXml?.let { BakeImageLoader.svgXmlCache.put(cacheKey, it) }
                        BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
                        val converted = if (wantLuminance) convertBitmapLuminanceToAlpha(bmp) else bmp
                        BakeImageLoader.mainHandler.post {
                            if (this.loadGeneration == gen && this.url == url) {
                                inFlightUrl = null
                                sourceBitmap = if (this.useLuminance == wantLuminance) {
                                    converted
                                } else if (this.useLuminance) {
                                    convertBitmapLuminanceToAlpha(bmp)
                                } else {
                                    bmp
                                }
                                svgXml = decoded.svgXml
                                naturalWDp = decoded.naturalWidthDp
                                naturalHDp = decoded.naturalHeightDp
                                invalidateComposed()
                                onUpdated()
                            }
                        }
                    } else {
                        BakeImageLoader.mainHandler.post {
                            if (this.loadGeneration == gen && this.inFlightUrl == url) {
                                inFlightUrl = null
                            }
                        }
                    }
                } catch (_: Throwable) {
                    BakeImageLoader.mainHandler.post {
                        if (this.loadGeneration == gen && this.inFlightUrl == url) {
                            inFlightUrl = null
                        }
                    }
                } finally {
                    conn?.disconnect()
                }
            }
            onUpdated()
            return
        }

        val decoded = BakeImageLoader.decodeLocal(
            hostView.context, url, bundleAssetPrefix, bundleDir, targetW, targetH, density, decodeAnimated = false,
        )
        val bmp = decoded?.bitmap
        if (decoded != null && bmp != null) {
            BakeImageLoader.bitmapCache.put(cacheKey, bmp)
            decoded.svgXml?.let { BakeImageLoader.svgXmlCache.put(cacheKey, it) }
            BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
            svgXml = decoded.svgXml
            naturalWDp = decoded.naturalWidthDp
            naturalHDp = decoded.naturalHeightDp
            sourceBitmap = if (this.useLuminance) convertBitmapLuminanceToAlpha(bmp) else bmp
        }
        onUpdated()
    }

    /** Composites the tiled mask onto the active `saveLayer` using `PorterDuff.Mode.DST_IN`. */
    fun drawMask(canvas: Canvas, w: Float, h: Float, density: Float) {
        val rawW = w.roundToInt()
        val rawH = h.roundToInt()
        if (rawW <= 0 || rawH <= 0) return
        val maxDim = maxOf(rawW, rawH)
        val downscale = if (maxDim > MAX_MASK_BITMAP_DIM) {
            MAX_MASK_BITMAP_DIM.toFloat() / maxDim.toFloat()
        } else {
            1f
        }
        val bw = (rawW * downscale).roundToInt().coerceIn(1, MAX_MASK_BITMAP_DIM)
        val bh = (rawH * downscale).roundToInt().coerceIn(1, MAX_MASK_BITMAP_DIM)
        val mask = ensureComposedMask(bw, bh, density * downscale)
        if (mask != null) {
            if (bw == rawW && bh == rawH) {
                canvas.drawBitmap(mask, 0f, 0f, dstInPaint)
            } else {
                dstRect.set(0f, 0f, w, h)
                canvas.drawBitmap(mask, null as Rect?, dstRect, dstInPaint)
            }
        } else {
            // While an async remote mask is pending or failed, mask evaluates to transparent.
            canvas.drawColor(0x00000000, PorterDuff.Mode.CLEAR)
        }
    }

    private fun ensureComposedMask(bw: Int, bh: Int, density: Float): Bitmap? {
        val existing = composedMask
        if (existing != null && composedW == bw && composedH == bh && composedDensity == density) {
            return existing
        }
        val baseBmp = sourceBitmap ?: return null
        if (baseBmp.width <= 0 || baseBmp.height <= 0) return null

        val layout = computeMaskLayout(
            boxW = bw.toFloat(),
            boxH = bh.toFloat(),
            bitmapW = baseBmp.width,
            bitmapH = baseBmp.height,
            naturalWDp = naturalWDp,
            naturalHDp = naturalHDp,
            density = density,
            sizeMode = sizeMode,
            repeatMode = repeatMode,
            widthAuto = widthAuto,
            heightAuto = heightAuto,
            widthPct = widthPct,
            widthPx = widthPx,
            heightPct = heightPct,
            heightPx = heightPx,
            posXPct = posXPct,
            posXPx = posXPx,
            posYPct = posYPct,
            posYPx = posYPx,
        ) ?: return null

        val tileBmp = maybeRerasterizeSvgTile(baseBmp, layout.drawW, layout.drawH, density)
        val scaleX = layout.drawW / tileBmp.width.toFloat()
        val scaleY = layout.drawH / tileBmp.height.toFloat()

        val out = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
        val maskCanvas = Canvas(out)
        for (r in layout.rowStart..layout.rowEnd) {
            for (c in layout.colStart..layout.colEnd) {
                matrix.setScale(scaleX, scaleY)
                matrix.postTranslate(layout.originX + c * layout.drawW, layout.originY + r * layout.drawH)
                maskCanvas.drawBitmap(tileBmp, matrix, tilePaint)
            }
        }
        composedMask = out
        composedW = bw
        composedH = bh
        composedDensity = density
        return out
    }

    private fun maybeRerasterizeSvgTile(base: Bitmap, drawW: Float, drawH: Float, density: Float): Bitmap {
        val xml = svgXml ?: return base
        val tw = drawW.roundToInt().coerceIn(1, MAX_MASK_BITMAP_DIM)
        val th = drawH.roundToInt().coerceIn(1, MAX_MASK_BITMAP_DIM)
        if (tw == base.width && th == base.height) return base
        val decoded = BakeImageLoader.rasterizeSvg(xml, tw, th, density) ?: return base
        val bmp = decoded.bitmap ?: return base
        return if (useLuminance) convertBitmapLuminanceToAlpha(bmp) else bmp
    }

    private fun convertBitmapLuminanceToAlpha(src: Bitmap): Bitmap {
        val w = src.width
        val h = src.height
        val pixels = IntArray(w * h)
        src.getPixels(pixels, 0, w, 0, 0, w, h)
        convertArgbPixelsLuminanceToAlpha(pixels)
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        out.setPixels(pixels, 0, w, 0, 0, w, h)
        return out
    }
}
