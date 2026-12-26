package com.bakenative

import android.content.Context
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.widget.ImageView
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.max
import kotlin.math.roundToInt

class BakeImageView(context: Context) : ImageView(context), BakeFramedView {
    private var frameL = 0
    private var frameT = 0
    private var frameR = 0
    private var frameB = 0
    internal val box = BakeBoxVisual()

    /** Each side's border width, px, when they differ (after `applyVisual`). */
    internal fun applyBorderWidths(top: Float, right: Float, bottom: Float, left: Float) {
        box.applyBorderWidths(top, right, bottom, left)
        invalidate()
    }

    private val contentRadii = FloatArray(8)
    private val drawMatrix = Matrix()
    private var onLoadListener: (() -> Unit)? = null
    private var onErrorListener: ((String) -> Unit)? = null
    internal var onNaturalSize: ((wDp: Float, hDp: Float) -> Unit)? = null
    internal var bundleAssetPrefix: String? = null
    internal var bundleDir: File? = null
    private var pendingSvgXml: String? = null
    private var lastSvgRasterW: Int = 0
    private var lastSvgRasterH: Int = 0
    private var activeAnimatedDrawable: Animatable? = null

    private fun stopAnimation() {
        activeAnimatedDrawable?.stop()
        activeAnimatedDrawable = null
    }

    private fun installAnimatedDrawable(drawable: Drawable) {
        stopAnimation()
        setImageDrawable(drawable)
        val anim = drawable as? Animatable
        activeAnimatedDrawable = anim
        if (isAttachedToWindow) {
            anim?.start()
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        activeAnimatedDrawable?.start()
    }

    override fun onDetachedFromWindow() {
        activeAnimatedDrawable?.stop()
        super.onDetachedFromWindow()
    }

    private var objectFit: Int = 0
    private var posXPct: Float = 0.5f
    private var posXPx: Float = 0f
    private var posYPct: Float = 0.5f
    private var posYPx: Float = 0f
    private var insetTopPx: Float = 0f
    private var insetRightPx: Float = 0f
    private var insetBottomPx: Float = 0f
    private var insetLeftPx: Float = 0f
    private var natWDp: Float = 0f
    private var natHDp: Float = 0f
    private var loadState: Int = 0 // 0 = idle, 1 = loaded, 2 = error
    private var lastErrorMessage: String = ""
    private var notifiedSource: String? = null
    /** Keeps `load` and `error` until JavaScript can hear them. */
    internal var earlyImages: BakeEarlyImages? = null
    private var matrixManaged: Boolean = true

    var sourceUri: String = ""
        private set

    init {
        scaleType = ScaleType.MATRIX
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (matrixManaged && pendingSvgXml == null && w > 0 && h > 0) {
            updateImageMatrix()
        }
    }

    private fun updateScaleMode() {
        val next = when (
            BakeImageLayoutMath.selectScaleMode(
                hasPendingSvg = pendingSvgXml != null,
                objectFit = objectFit,
                posXPct = posXPct,
                posXPx = posXPx,
                posYPct = posYPct,
                posYPx = posYPx,
                insetTopPx = insetTopPx,
                insetRightPx = insetRightPx,
                insetBottomPx = insetBottomPx,
                insetLeftPx = insetLeftPx,
            )
        ) {
            BakeImageScaleMode.CENTER_CROP -> ScaleType.CENTER_CROP
            BakeImageScaleMode.FIT_XY -> ScaleType.FIT_XY
            BakeImageScaleMode.MATRIX -> ScaleType.MATRIX
        }
        matrixManaged = next == ScaleType.MATRIX
        if (scaleType != next) {
            scaleType = next
        }
    }

    private fun scheduleLoadNotification(expectedSrc: String) {
        if (expectedSrc.isEmpty()) return
        BakeImageLoader.mainHandler.post {
            if (sourceUri != expectedSrc || notifiedSource == expectedSrc) return@post
            if (loadState == 1) {
                val cb = onLoadListener ?: return@post
                if (earlyImages?.holds(this) == true) return@post
                notifiedSource = expectedSrc
                cb.invoke()
            } else if (loadState == 2) {
                val cb = onErrorListener ?: return@post
                if (earlyImages?.holds(this) == true) return@post
                notifiedSource = expectedSrc
                cb.invoke(lastErrorMessage)
            }
        }
    }

    internal fun releaseCallbacks() {
        setLoadHandlers(null, null)
        onNaturalSize = null
    }

    /** The payload of `load`: the size of the file in CSS px, whatever the box and the density are. */
    internal fun naturalSizeJson(): String = "{\"naturalWidth\":$natWDp,\"naturalHeight\":$natHDp}"

    fun setLoadHandlers(onLoad: (() -> Unit)?, onError: ((String) -> Unit)?) {
        onLoadListener = onLoad
        onErrorListener = onError
        if (onLoad != null || onError != null) tellLoadAgain()
    }

    /** Tells what became of the picture, if that is known and JavaScript has not heard it. */
    internal fun tellLoadAgain() {
        if (loadState != 0 && notifiedSource != sourceUri) scheduleLoadNotification(sourceUri)
    }

    override fun applyFrame(l: Int, t: Int, r: Int, b: Int) {
        val newW = max(0, r - l)
        val newH = max(0, b - t)
        val sizeChanged = (frameR - frameL) != newW || (frameB - frameT) != newH
        if (frameL == l && frameT == t && frameR == r && frameB == b && width == newW && height == newH) return
        frameL = l; frameT = t; frameR = r; frameB = b
        measure(
            MeasureSpec.makeMeasureSpec(newW, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(newH, MeasureSpec.EXACTLY),
        )
        layout(l, t, r, b)
        val svg = pendingSvgXml
        if (sizeChanged && svg != null && newW > 0 && newH > 0) {
            rerasterizeSvgIfNeeded(svg)
        }
        updateImageMatrix()
    }

    private fun rerasterizeSvgIfNeeded(svg: String) {
        val (dw, dh) = computeDrawnSizePx(natWDp, natHDp)
        val rw = dw.roundToInt().coerceIn(1, 2048)
        val rh = dh.roundToInt().coerceIn(1, 2048)
        if (rw == lastSvgRasterW && rh == lastSvgRasterH) return
        val decoded = BakeImageLoader.rasterizeSvg(svg, rw, rh, resources.displayMetrics.density) ?: return
        lastSvgRasterW = rw
        lastSvgRasterH = rh
        natWDp = decoded.naturalWidthDp
        natHDp = decoded.naturalHeightDp
        setImageBitmap(decoded.bitmap)
    }

    override fun applyVisual(
        bgArgb: Int,
        rTL: Float,
        rTR: Float,
        rBR: Float,
        rBL: Float,
        borderWidthPx: Float,
        borderArgb: Int,
        opacity: Float,
        overflowClip: Boolean,
        elevationPx: Float,
        zIndex: Int,
        borderStyle: Int,
    ) {
        box.applyVisual(bgArgb, rTL, rTR, rBR, rBL, borderWidthPx, borderArgb, borderStyle, overflowClip)
        if (alpha != opacity) alpha = opacity
        if (elevation != elevationPx) elevation = elevationPx
        val tz = zIndex.toFloat()
        if (translationZ != tz) translationZ = tz
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        box.drawBackground(canvas, w, h)
        val il = insetLeftPx.coerceIn(0f, w)
        val it = insetTopPx.coerceIn(0f, h)
        val ir = (w - insetRightPx).coerceIn(il, w)
        val ib = (h - insetBottomPx).coerceIn(it, h)
        if (ir > il && ib > it) {
            val save = canvas.save()
            if (box.hasAnyRadius) BakeImageLayoutMath.contentRadii(box.radii, il, it, w - ir, h - ib, contentRadii)
            box.clipToBounds(canvas, il, it, ir, ib, contentRadii)
            super.onDraw(canvas)
            canvas.restoreToCount(save)
        }
        box.drawBorder(canvas, w, h)
    }

    private fun liveWidthPx(): Float = if (width > 0) width.toFloat() else max(0f, (frameR - frameL).toFloat())
    private fun liveHeightPx(): Float = if (height > 0) height.toFloat() else max(0f, (frameB - frameT).toFloat())

    private fun computeDrawnSizePx(refNatW: Float, refNatH: Float): Pair<Float, Float> {
        val cw = (liveWidthPx() - insetLeftPx - insetRightPx).coerceAtLeast(1f)
        val ch = (liveHeightPx() - insetTopPx - insetBottomPx).coerceAtLeast(1f)
        return BakeImageLayoutMath.computeObjectFitDrawnSize(
            objectFit = objectFit,
            contentW = cw,
            contentH = ch,
            refNatWDp = refNatW,
            refNatHDp = refNatH,
            density = resources.displayMetrics.density,
        )
    }

    private fun updateImageMatrix() {
        updateScaleMode()
        if (!matrixManaged) return
        val d = drawable ?: return
        val transform = BakeImageLayoutMath.computeObjectFitTransform(
            objectFit = objectFit,
            viewW = liveWidthPx(),
            viewH = liveHeightPx(),
            bmpW = d.intrinsicWidth.toFloat(),
            bmpH = d.intrinsicHeight.toFloat(),
            natWDp = natWDp,
            natHDp = natHDp,
            posXPct = posXPct,
            posXPx = posXPx,
            posYPct = posYPct,
            posYPx = posYPx,
            insetTopPx = insetTopPx,
            insetRightPx = insetRightPx,
            insetBottomPx = insetBottomPx,
            insetLeftPx = insetLeftPx,
            density = resources.displayMetrics.density,
        ) ?: return
        drawMatrix.setScale(transform.scaleX, transform.scaleY)
        drawMatrix.postTranslate(transform.tx, transform.ty)
        imageMatrix = drawMatrix
    }

    private fun cacheDecodedImage(cacheKey: String, decoded: BakeDecodedImage) {
        if (decoded.animatedFrames != null) {
            BakeImageLoader.animatedFramesCache.put(cacheKey, decoded.animatedFrames)
        } else if (decoded.animatedBytes != null) {
            BakeImageLoader.animatedBytesCache.put(cacheKey, decoded.animatedBytes)
        } else if (decoded.bitmap != null) {
            BakeImageLoader.bitmapCache.put(cacheKey, decoded.bitmap)
            decoded.svgXml?.let { BakeImageLoader.svgXmlCache.put(cacheKey, it) }
        }
        BakeImageLoader.naturalSizeCache[cacheKey] = decoded.naturalWidthDp to decoded.naturalHeightDp
    }

    private fun installDecodedImage(src: String, decoded: BakeDecodedImage) {
        pendingSvgXml = decoded.svgXml
        natWDp = decoded.naturalWidthDp
        natHDp = decoded.naturalHeightDp
        if (decoded.animatedFrames != null) {
            installAnimatedDrawable(decoded.animatedFrames.createDrawable())
        } else if (decoded.animatedDrawable != null) {
            installAnimatedDrawable(decoded.animatedDrawable)
        } else if (decoded.svgXml != null && decoded.bitmap != null) {
            stopAnimation()
            lastSvgRasterW = decoded.bitmap.width
            lastSvgRasterH = decoded.bitmap.height
            setImageBitmap(decoded.bitmap)
            if (frameR > frameL && frameB > frameT) {
                rerasterizeSvgIfNeeded(decoded.svgXml)
            }
        } else if (decoded.bitmap != null) {
            stopAnimation()
            setImageBitmap(decoded.bitmap)
        }
        updateImageMatrix()
        onNaturalSize?.invoke(decoded.naturalWidthDp, decoded.naturalHeightDp)
        loadState = 1
        scheduleLoadNotification(src)
    }

    fun applySource(src: String, objectFit: Int) {
        applySource(src, objectFit, 0.5f, 0f, 0.5f, 0f, 0f, 0f, 0f, 0f)
    }

    internal fun applySource(
        src: String,
        objectFit: Int,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        insetTopPx: Float,
        insetRightPx: Float,
        insetBottomPx: Float,
        insetLeftPx: Float,
    ) {
        val changed = sourceUri != src
        sourceUri = src
        this.objectFit = objectFit and 0x7F
        this.posXPct = posXPct
        this.posXPx = posXPx
        this.posYPct = posYPct
        this.posYPx = posYPx
        this.insetTopPx = insetTopPx
        this.insetRightPx = insetRightPx
        this.insetBottomPx = insetBottomPx
        this.insetLeftPx = insetLeftPx
        if (!changed) {
            pendingSvgXml?.let { rerasterizeSvgIfNeeded(it) }
            updateImageMatrix()
            invalidate()
            return
        }
        pendingSvgXml = null
        lastSvgRasterW = 0
        lastSvgRasterH = 0
        loadState = 0
        lastErrorMessage = ""
        notifiedSource = null
        if (src.isEmpty()) {
            stopAnimation()
            natWDp = 0f
            natHDp = 0f
            setImageBitmap(null)
            return
        }
        val cacheKey = BakeImageLayoutMath.imageCacheKey(bundleAssetPrefix, bundleDir?.absolutePath, src)
        val cachedAnim = BakeImageLoader.animatedFramesCache.get(cacheKey)
        if (cachedAnim != null) {
            natWDp = cachedAnim.width.toFloat()
            natHDp = cachedAnim.height.toFloat()
            installAnimatedDrawable(cachedAnim.createDrawable())
            updateImageMatrix()
            onNaturalSize?.invoke(natWDp, natHDp)
            loadState = 1
            scheduleLoadNotification(src)
            return
        }
        val cachedAnimBytes = BakeImageLoader.animatedBytesCache.get(cacheKey)
        if (cachedAnimBytes != null) {
            val animDrawable = BakeAnimatedImageDecoder.decodeAnimatedGifOrWebp(cachedAnimBytes)
            if (animDrawable != null) {
                val nat = BakeImageLoader.naturalSizeCache[cacheKey]
                natWDp = nat?.first ?: animDrawable.intrinsicWidth.toFloat()
                natHDp = nat?.second ?: animDrawable.intrinsicHeight.toFloat()
                installAnimatedDrawable(animDrawable)
                updateImageMatrix()
                onNaturalSize?.invoke(natWDp, natHDp)
                loadState = 1
                scheduleLoadNotification(src)
                return
            }
        }
        val cached = BakeImageLoader.bitmapCache.get(cacheKey)
        if (cached != null) {
            stopAnimation()
            val nat = BakeImageLoader.naturalSizeCache[cacheKey]
            val cachedSvg = BakeImageLoader.svgXmlCache.get(cacheKey)
            pendingSvgXml = cachedSvg
            natWDp = nat?.first ?: cached.width.toFloat()
            natHDp = nat?.second ?: cached.height.toFloat()
            if (cachedSvg != null) {
                lastSvgRasterW = cached.width
                lastSvgRasterH = cached.height
                setImageBitmap(cached)
                if (frameR > frameL && frameB > frameT) {
                    rerasterizeSvgIfNeeded(cachedSvg)
                }
            } else {
                setImageBitmap(cached)
            }
            updateImageMatrix()
            onNaturalSize?.invoke(natWDp, natHDp)
            loadState = 1
            scheduleLoadNotification(src)
            return
        }

        val density = resources.displayMetrics.density
        val targetW = max(0, frameR - frameL)
        val targetH = max(0, frameB - frameT)

        if (src.startsWith("http://") || src.startsWith("https://")) {
            BakeImageLoader.pool.execute {
                try {
                    val conn = (URL(src).openConnection() as HttpURLConnection).apply {
                        connectTimeout = 15_000
                        readTimeout = 15_000
                        instanceFollowRedirects = true
                    }
                    val bytes = conn.inputStream.use { it.readBytes() }
                    conn.disconnect()
                    val decoded = BakeImageLoader.decodeBytes(bytes, src, targetW, targetH, density)
                    if (decoded != null) {
                        cacheDecodedImage(cacheKey, decoded)
                        BakeImageLoader.mainHandler.post {
                            if (sourceUri == src) {
                                installDecodedImage(src, decoded)
                            }
                        }
                    } else {
                        BakeImageLoader.mainHandler.post {
                            if (sourceUri == src) {
                                loadState = 2
                                lastErrorMessage = "decode failed: $src"
                                scheduleLoadNotification(src)
                            }
                        }
                    }
                } catch (t: Throwable) {
                    BakeImageLoader.mainHandler.post {
                        if (sourceUri == src) {
                            loadState = 2
                            lastErrorMessage = t.message ?: "network error"
                            scheduleLoadNotification(src)
                        }
                    }
                }
            }
            return
        }

        val decoded = BakeImageLoader.decodeLocal(context, src, bundleAssetPrefix, bundleDir, targetW, targetH, density)
        if (decoded != null) {
            cacheDecodedImage(cacheKey, decoded)
            installDecodedImage(src, decoded)
        } else {
            stopAnimation()
            natWDp = 0f
            natHDp = 0f
            setImageBitmap(null)
            loadState = 2
            lastErrorMessage = BakeFileAddress.refusal(src) ?: "missing image: $src"
            scheduleLoadNotification(src)
        }
    }
}
