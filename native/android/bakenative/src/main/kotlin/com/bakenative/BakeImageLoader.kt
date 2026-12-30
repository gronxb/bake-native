package com.bakenative

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.drawable.Drawable
import android.media.ExifInterface
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.LruCache
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.ByteBuffer
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

internal data class BakeDecodedImage(
    val bitmap: Bitmap?,
    val naturalWidthDp: Float,
    val naturalHeightDp: Float,
    val svgXml: String? = null,
    val animatedFrames: BakeAnimatedFrames? = null,
    val animatedDrawable: Drawable? = null,
    val animatedBytes: ByteArray? = null,
)

internal object BakeImageLoader {
    // 32 MiB holds eight 1024 × 1024 ARGB images. A count limit lets large photos dominate memory.
    // Reconfigured bitmaps can still own a larger allocation than their current pixels require.
    val bitmapCache = object : LruCache<String, Bitmap>(32 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.allocationByteCount
    }
    val svgXmlCache = object : LruCache<String, String>(96) {}
    val animatedFramesCache = object : LruCache<String, BakeAnimatedFrames>(24 * 1024) {
        override fun sizeOf(key: String, value: BakeAnimatedFrames): Int = value.byteSizeKb
    }
    val animatedBytesCache = object : LruCache<String, ByteArray>(8 * 1024) {
        override fun sizeOf(key: String, value: ByteArray): Int = (value.size / 1024).coerceAtLeast(1)
    }
    val naturalSizeCache = ConcurrentHashMap<String, Pair<Float, Float>>()
    val pool = Executors.newFixedThreadPool(4)
    val mainHandler = Handler(Looper.getMainLooper())

    fun isSvgUri(src: String): Boolean = BakeSvgParser.isSvgUri(src)

    fun isSvgBytes(bytes: ByteArray): Boolean = BakeSvgParser.isSvgBytes(bytes)

    fun substituteCurrentColor(xml: String, colorArgb: Int): String =
        BakeSvgParser.substituteCurrentColor(xml, colorArgb)

    fun parseSvgNaturalSize(xml: String): Pair<Float, Float>? =
        BakeSvgParser.parseSvgNaturalSize(xml)

    fun percentDecodeUtf8(input: String): String =
        BakeSvgParser.percentDecodeUtf8(input)

    fun decodeSvgDataUri(src: String): String? {
        val comma = src.indexOf(',')
        if (comma < 0) return null
        val meta = src.substring(0, comma).lowercase(Locale.US)
        val payload = src.substring(comma + 1)
        return try {
            if (meta.contains(";base64")) {
                String(Base64.decode(payload, Base64.DEFAULT), Charsets.UTF_8)
            } else {
                percentDecodeUtf8(payload)
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun rasterizeSvg(
        xml: String,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
    ): BakeDecodedImage? {
        val dims = BakeSvgParser.computeSvgRasterDimensions(xml, targetWPx, targetHPx, density)
        val bytes = try {
            BakeNativeRootView.rasterizeSvgImage(xml, dims.widthPx, dims.heightPx, dims.cssW, dims.cssH)
        } catch (_: Throwable) {
            null
        } ?: return null
        if (bytes.size < dims.widthPx * dims.heightPx * 4) return null
        val bmp = Bitmap.createBitmap(dims.widthPx, dims.heightPx, Bitmap.Config.ARGB_8888)
        bmp.copyPixelsFromBuffer(ByteBuffer.wrap(bytes))
        return BakeDecodedImage(bmp, dims.naturalWidthDp, dims.naturalHeightDp, xml)
    }

    fun readBundledBytes(
        context: Context,
        relPath: String,
        bundleAssetPrefix: String?,
        bundleDir: File?,
    ): ByteArray? {
        if (bundleDir != null) {
            for (rel in BakeImageLayoutMath.bundledFileCandidates(relPath)) {
                val f = File(bundleDir, rel)
                if (f.isFile) {
                    runCatching { f.readBytes() }.getOrNull()?.let { return it }
                }
            }
        }
        for (path in BakeImageLayoutMath.bundledAssetCandidates(relPath, bundleAssetPrefix)) {
            try {
                context.assets.open(path).use { return it.readBytes() }
            } catch (_: Throwable) {
            }
        }
        return null
    }

    fun decodeBytes(
        bytes: ByteArray,
        src: String,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
        decodeAnimated: Boolean = true,
    ): BakeDecodedImage? {
        if (isSvgUri(src) || isSvgBytes(bytes)) {
            val xml = String(bytes, Charsets.UTF_8)
            return rasterizeSvg(xml, targetWPx, targetHPx, density)
        }
        if (decodeAnimated) {
            if (BakeAnimatedImageDecoder.isApng(bytes)) {
                BakeAnimatedImageDecoder.decodeApng(bytes)?.let { anim ->
                    return BakeDecodedImage(
                        bitmap = anim.frames[0].bitmap,
                        naturalWidthDp = anim.width.toFloat(),
                        naturalHeightDp = anim.height.toFloat(),
                        svgXml = null,
                        animatedFrames = anim,
                    )
                }
            }
            val animDrawable = BakeAnimatedImageDecoder.decodeAnimatedGifOrWebp(bytes)
            if (animDrawable != null && animDrawable.intrinsicWidth > 0 && animDrawable.intrinsicHeight > 0) {
                return BakeDecodedImage(
                    bitmap = null,
                    naturalWidthDp = animDrawable.intrinsicWidth.toFloat(),
                    naturalHeightDp = animDrawable.intrinsicHeight.toFloat(),
                    svgXml = null,
                    animatedDrawable = animDrawable,
                    animatedBytes = bytes,
                )
            }
        }
        val bmp = if (Build.VERSION.SDK_INT >= 28) {
            runCatching {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, _, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            }.getOrNull()
        } else {
            null
        } ?: run {
            val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
            val orient = runCatching {
                ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
            val m = Matrix()
            when (orient) {
                ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
                ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
                ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.postScale(1f, -1f)
                ExifInterface.ORIENTATION_TRANSPOSE -> { m.postScale(-1f, 1f); m.postRotate(270f) }
                ExifInterface.ORIENTATION_TRANSVERSE -> { m.postScale(-1f, 1f); m.postRotate(90f) }
            }
            if (!m.isIdentity) {
                Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
            } else {
                raw
            }
        }
        return BakeDecodedImage(
            bitmap = bmp,
            naturalWidthDp = bmp.width.toFloat(),
            naturalHeightDp = bmp.height.toFloat(),
            svgXml = null,
        )
    }

    fun decodeLocal(
        context: Context,
        src: String,
        bundleAssetPrefix: String?,
        bundleDir: File?,
        targetWPx: Int,
        targetHPx: Int,
        density: Float,
        decodeAnimated: Boolean = true,
    ): BakeDecodedImage? {
        return try {
            when {
                src.startsWith("data:image/svg+xml", ignoreCase = true) -> {
                    val xml = decodeSvgDataUri(src) ?: return null
                    rasterizeSvg(xml, targetWPx, targetHPx, density)
                }
                src.startsWith("data:", ignoreCase = true) -> {
                    val idx = src.indexOf(";base64,", ignoreCase = true)
                    if (idx >= 0) {
                        val b64 = src.substring(idx + 8)
                        val bytes = Base64.decode(b64, Base64.DEFAULT)
                        decodeBytes(bytes, src, targetWPx, targetHPx, density, decodeAnimated)
                    } else null
                }
                BakeFileAddress.isAddress(src) -> {
                    val f = File(BakeFileAddress.path(src))
                    if (!f.isFile) null else decodeBytes(f.readBytes(), src, targetWPx, targetHPx, density, decodeAnimated)
                }
                src.startsWith("asset://") -> {
                    val name = src.removePrefix("asset://").trimStart('/')
                    val bytes = readBundledBytes(context, name, bundleAssetPrefix, bundleDir) ?: return null
                    decodeBytes(bytes, src, targetWPx, targetHPx, density, decodeAnimated)
                }
                else -> {
                    val clean = src.trimStart('/')
                    val bytes = readBundledBytes(context, clean, bundleAssetPrefix, bundleDir)
                        ?: runCatching { File(src).takeIf { it.isFile }?.readBytes() }.getOrNull()
                        ?: return null
                    decodeBytes(bytes, src, targetWPx, targetHPx, density, decodeAnimated)
                }
            }
        } catch (_: Throwable) {
            null
        }
    }
}
