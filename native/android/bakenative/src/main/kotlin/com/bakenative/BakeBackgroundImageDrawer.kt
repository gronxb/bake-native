package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.view.View
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Shared CSS `background-image` loader and drawer for `BakeView` and `BakeText`. */
internal class BakeBackgroundImageDrawer {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val matrix = Matrix()
    private var url: String = ""
    private var sizeMode: Int = 0
    private var repeatMode: Int = 0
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
    private var bitmap: Bitmap? = null
    private var naturalWDp: Float = 0f
    private var naturalHDp: Float = 0f

    val hasBitmap: Boolean get() = bitmap != null
    val hasSource: Boolean get() = url.isNotEmpty()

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
        bundleAssetPrefix: String?,
        bundleDir: File?,
        onUpdated: () -> Unit,
    ) {
        val urlChanged = this.url != url
        this.url = url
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
        if (url.isEmpty()) {
            bitmap = null
            naturalWDp = 0f
            naturalHDp = 0f
            onUpdated()
            return
        }
        if (!urlChanged && bitmap != null) {
            onUpdated()
            return
        }
        val cacheKey = backgroundImageCacheKey(bundleAssetPrefix, bundleDir?.absolutePath, url)
        val cached = BakeImageLoader.bitmapCache.get(cacheKey)
        if (cached != null) {
            bitmap = cached
            val nat = BakeImageLoader.naturalSizeCache[cacheKey]
            naturalWDp = nat?.first ?: cached.width.toFloat()
            naturalHDp = nat?.second ?: cached.height.toFloat()
            onUpdated()
            return
        }
        val density = hostView.resources.displayMetrics.density
        val targetW = hostView.width
        val targetH = hostView.height
        if (url.startsWith("http://") || url.startsWith("https://")) {
            BakeImageLoader.pool.execute {
                try {
                    val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15_000
                        readTimeout = 15_000
                        instanceFollowRedirects = true
                    }
                    val bytes = conn.inputStream.use { it.readBytes() }
                    conn.disconnect()
                    val decoded = BakeImageLoader.decodeBytes(bytes, url, targetW, targetH, density, decodeAnimated = false)
                    val bmp = decoded?.bitmap
                    if (decoded != null && bmp != null) {
                        cacheBackground(cacheKey, decoded, bmp)
                        BakeImageLoader.mainHandler.post {
                            if (this.url == url) {
                                bitmap = bmp
                                naturalWDp = decoded.naturalWidthDp
                                naturalHDp = decoded.naturalHeightDp
                                onUpdated()
                            }
                        }
                    }
                } catch (_: Throwable) {
                }
            }
            return
        }
        val decoded = BakeImageLoader.decodeLocal(hostView.context, url, bundleAssetPrefix, bundleDir, targetW, targetH, density, decodeAnimated = false)
        val bmp = decoded?.bitmap
        if (decoded != null && bmp != null) {
            cacheBackground(cacheKey, decoded, bmp)
            bitmap = bmp
            naturalWDp = decoded.naturalWidthDp
            naturalHDp = decoded.naturalHeightDp
        } else {
            bitmap = null
        }
        onUpdated()
    }

    private fun cacheBackground(key: String, decoded: BakeDecodedImage, bitmap: Bitmap) {
        // An image view can reuse this URL at a different size and needs the original SVG.
        decoded.svgXml?.let { BakeImageLoader.svgXmlCache.put(key, it) }
        BakeImageLoader.naturalSizeCache[key] = decoded.naturalWidthDp to decoded.naturalHeightDp
        BakeImageLoader.bitmapCache.put(key, bitmap)
    }

    fun draw(canvas: Canvas, box: BakeBoxVisual, w: Float, h: Float, density: Float) {
        val bmp = bitmap ?: return
        if (bmp.width <= 0 || bmp.height <= 0 || w <= 0f || h <= 0f) return
        val save = canvas.save()
        box.clipToBounds(canvas, 0f, 0f, w, h)

        // CSS Backgrounds 3 §3.8: default `background-origin` is `padding-box` (inset by border
        // widths), while `background-clip` defaults to `border-box`.
        val ins = if (box.borderIsRing) FloatArray(4) else box.paddingBoxInsets()
        val layout = computeBackgroundImageLayout(
            boxW = w,
            boxH = h,
            bitmapW = bmp.width,
            bitmapH = bmp.height,
            naturalWDp = naturalWDp,
            naturalHDp = naturalHDp,
            density = density,
            padL = ins[0],
            padT = ins[1],
            padR = ins[2],
            padB = ins[3],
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
        )
        if (layout != null) {
            for (r in layout.rowStart..layout.rowEnd) {
                for (c in layout.colStart..layout.colEnd) {
                    matrix.setScale(layout.scaleX, layout.scaleY)
                    matrix.postTranslate(layout.originX + c * layout.drawW, layout.originY + r * layout.drawH)
                    canvas.drawBitmap(bmp, matrix, paint)
                }
            }
        }
        canvas.restoreToCount(save)
    }
}
