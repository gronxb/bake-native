package com.bakenative

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.drawable.Animatable
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.zip.CRC32

internal data class BakeAnimatedFrame(
    val bitmap: Bitmap,
    val delayMs: Long,
)

internal class BakeAnimatedFrames(
    val frames: List<BakeAnimatedFrame>,
    val width: Int,
    val height: Int,
    val repeatCount: Int, // 0 = infinite
) {
    val byteSizeKb: Int = ((width.toLong() * height.toLong() * 4L * frames.size) / 1024L).toInt().coerceAtLeast(1)

    fun createDrawable(): BakeAnimatedDrawable = BakeAnimatedDrawable(this)
}

/**
 * Lightweight frame-scheduled [Drawable] for decoded APNG animations.
 * Multiple views can each hold their own [BakeAnimatedDrawable] backed by the same
 * immutable [BakeAnimatedFrames] without colliding on drawable callbacks.
 */
internal class BakeAnimatedDrawable(
    private val data: BakeAnimatedFrames,
) : Drawable(), Animatable {
    private val handler = Handler(Looper.getMainLooper())
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private var frameIndex = 0
    private var completedLoops = 0
    private var running = false
    private var pausedByVisibility = false

    private val ticker = Runnable {
        if (!running || data.frames.size <= 1) return@Runnable
        val next = frameIndex + 1
        if (next >= data.frames.size) {
            completedLoops++
            if (data.repeatCount > 0 && completedLoops >= data.repeatCount) {
                running = false
                return@Runnable
            }
            frameIndex = 0
        } else {
            frameIndex = next
        }
        invalidateSelf()
        scheduleNext()
    }

    internal val currentFrameIndex: Int
        get() = frameIndex

    internal val frameCount: Int
        get() = data.frames.size

    private fun scheduleNext() {
        if (!running || data.frames.size <= 1) return
        val delay = data.frames[frameIndex].delayMs.coerceAtLeast(10L)
        handler.postAtTime(ticker, SystemClock.uptimeMillis() + delay)
    }

    override fun start() {
        pausedByVisibility = false
        if (running || data.frames.size <= 1) return
        running = true
        if (data.repeatCount > 0 && completedLoops >= data.repeatCount) {
            frameIndex = 0
            completedLoops = 0
        }
        scheduleNext()
    }

    override fun stop() {
        pausedByVisibility = false
        if (!running) return
        running = false
        handler.removeCallbacks(ticker)
    }

    override fun isRunning(): Boolean = running

    override fun setVisible(visible: Boolean, restart: Boolean): Boolean {
        val changed = super.setVisible(visible, restart)
        if (!visible) {
            if (running) {
                pausedByVisibility = true
                running = false
                handler.removeCallbacks(ticker)
            }
        } else if (restart || pausedByVisibility) {
            if (restart) {
                frameIndex = 0
                completedLoops = 0
            }
            if (pausedByVisibility || running) {
                pausedByVisibility = false
                running = true
                handler.removeCallbacks(ticker)
                scheduleNext()
            }
        }
        return changed
    }

    override fun draw(canvas: Canvas) {
        val frame = data.frames.getOrNull(frameIndex) ?: return
        val b = bounds
        if (b.isEmpty) {
            canvas.drawBitmap(frame.bitmap, 0f, 0f, paint)
        } else {
            canvas.drawBitmap(frame.bitmap, null, b, paint)
        }
    }

    override fun getIntrinsicWidth(): Int = data.width
    override fun getIntrinsicHeight(): Int = data.height

    override fun setAlpha(alpha: Int) {
        if (paint.alpha != alpha) {
            paint.alpha = alpha
            invalidateSelf()
        }
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        invalidateSelf()
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}

internal object BakeAnimatedImageDecoder {
    private const val MAX_FRAMES = 240
    private const val MAX_CANVAS_DIM = 2048
    private const val MAX_DECODED_BYTES = 24L * 1024L * 1024L

    private val PNG_SIG = byteArrayOf(
        0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
    )

    private const val CHUNK_IHDR = 0x49484452
    private const val CHUNK_PLTE = 0x504C5445
    private const val CHUNK_TRNS = 0x74524E53
    private const val CHUNK_GAMA = 0x67414D41
    private const val CHUNK_CHRM = 0x6348524D
    private const val CHUNK_SRGB = 0x73524742
    private const val CHUNK_ICCP = 0x69434350
    private const val CHUNK_ACTL = 0x6163544C
    private const val CHUNK_FCTL = 0x6663544C
    private const val CHUNK_IDAT = 0x49444154
    private const val CHUNK_FDAT = 0x66644154
    private const val CHUNK_IEND = 0x49454E44

    private const val DISPOSE_NONE = 0
    private const val DISPOSE_BACKGROUND = 1
    private const val DISPOSE_PREVIOUS = 2

    private const val BLEND_SOURCE = 0

    private data class RawChunk(val type: Int, val offset: Int, val length: Int)

    private data class FrameControl(
        val width: Int,
        val height: Int,
        val xOffset: Int,
        val yOffset: Int,
        val delayNum: Int,
        val delayDen: Int,
        val disposeOp: Int,
        val blendOp: Int,
        val dataChunks: MutableList<Pair<Int, Int>> = mutableListOf(), // (offset, length) of raw payload
        var isIdat: Boolean = false,
    )

    fun isAnimatedGifOrWebp(bytes: ByteArray): Boolean {
        if (bytes.size >= 6 &&
            bytes[0] == 'G'.code.toByte() &&
            bytes[1] == 'I'.code.toByte() &&
            bytes[2] == 'F'.code.toByte() &&
            bytes[3] == '8'.code.toByte()
        ) {
            return true
        }
        // WebP extended format (RIFF....WEBPVP8X): animation bit is bit 1 (0x02) of byte 20.
        if (bytes.size >= 30 &&
            bytes[0] == 'R'.code.toByte() &&
            bytes[1] == 'I'.code.toByte() &&
            bytes[2] == 'F'.code.toByte() &&
            bytes[3] == 'F'.code.toByte() &&
            bytes[8] == 'W'.code.toByte() &&
            bytes[9] == 'E'.code.toByte() &&
            bytes[10] == 'B'.code.toByte() &&
            bytes[11] == 'P'.code.toByte() &&
            bytes[12] == 'V'.code.toByte() &&
            bytes[13] == 'P'.code.toByte() &&
            bytes[14] == '8'.code.toByte() &&
            bytes[15] == 'X'.code.toByte()
        ) {
            return (bytes[20].toInt() and 0x02) != 0
        }
        return false
    }

    fun decodeAnimatedGifOrWebp(bytes: ByteArray): Drawable? {
        if (Build.VERSION.SDK_INT < 28 || !isAnimatedGifOrWebp(bytes)) return null
        return runCatching {
            val drawable = ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, _, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
            if (drawable is AnimatedImageDrawable) drawable else null
        }.getOrNull()
    }

    fun isApng(bytes: ByteArray): Boolean {
        if (!hasPngSignature(bytes)) return false
        var pos = 8
        while (pos + 12 <= bytes.size) {
            val len = readIntBE(bytes, pos)
            val type = readIntBE(bytes, pos + 4)
            if (len < 0 || pos.toLong() + 12L + len.toLong() > bytes.size.toLong()) return false
            if (type == CHUNK_ACTL && len >= 8) {
                val numFrames = readIntBE(bytes, pos + 8)
                return numFrames > 1
            }
            if (type == CHUNK_IDAT || type == CHUNK_IEND) return false
            pos += 12 + len
        }
        return false
    }

    fun decodeApng(bytes: ByteArray): BakeAnimatedFrames? {
        if (!hasPngSignature(bytes)) return null
        var ihdrDataOffset = -1
        var canvasW = 0
        var canvasH = 0
        var numFrames = 0
        var numPlays = 0
        val sharedChunks = mutableListOf<RawChunk>()
        val frames = mutableListOf<FrameControl>()
        var currentFrame: FrameControl? = null
        var seenIdat = false

        var pos = 8
        while (pos + 12 <= bytes.size) {
            val len = readIntBE(bytes, pos)
            val type = readIntBE(bytes, pos + 4)
            if (len < 0 || pos.toLong() + 12L + len.toLong() > bytes.size.toLong()) return null
            val dataOff = pos + 8
            when (type) {
                CHUNK_IHDR -> {
                    if (len != 13) return null
                    ihdrDataOffset = dataOff
                    canvasW = readIntBE(bytes, dataOff)
                    canvasH = readIntBE(bytes, dataOff + 4)
                    if (canvasW <= 0 || canvasH <= 0 || canvasW > MAX_CANVAS_DIM || canvasH > MAX_CANVAS_DIM) {
                        return null
                    }
                }
                CHUNK_ACTL -> {
                    if (len < 8) return null
                    numFrames = readIntBE(bytes, dataOff)
                    numPlays = readIntBE(bytes, dataOff + 4)
                    if (numFrames <= 1 || numFrames > MAX_FRAMES) return null
                }
                CHUNK_PLTE, CHUNK_TRNS, CHUNK_GAMA, CHUNK_CHRM, CHUNK_SRGB, CHUNK_ICCP -> {
                    sharedChunks.add(RawChunk(type, dataOff, len))
                }
                CHUNK_FCTL -> {
                    if (len < 26) return null
                    if (frames.size >= MAX_FRAMES) return null
                    if (numFrames > 0 && frames.size >= numFrames) return null
                    val fw = readIntBE(bytes, dataOff + 4)
                    val fh = readIntBE(bytes, dataOff + 8)
                    val fx = readIntBE(bytes, dataOff + 12)
                    val fy = readIntBE(bytes, dataOff + 16)
                    val delayNum = readUShortBE(bytes, dataOff + 20)
                    val delayDen = readUShortBE(bytes, dataOff + 22)
                    val disposeOp = bytes[dataOff + 24].toInt() and 0xFF
                    val blendOp = bytes[dataOff + 25].toInt() and 0xFF
                    if (fw <= 0 || fh <= 0 || fx < 0 || fy < 0 ||
                        fx.toLong() + fw.toLong() > canvasW.toLong() ||
                        fy.toLong() + fh.toLong() > canvasH.toLong()
                    ) {
                        return null
                    }
                    val fc = FrameControl(fw, fh, fx, fy, delayNum, delayDen, disposeOp, blendOp)
                    frames.add(fc)
                    currentFrame = fc
                }
                CHUNK_IDAT -> {
                    seenIdat = true
                    val cf = currentFrame
                    if (cf != null && frames.size == 1 && !cf.isIdat && cf.dataChunks.isEmpty()) {
                        cf.isIdat = true
                    }
                    if (cf != null && cf.isIdat) {
                        cf.dataChunks.add(dataOff to len)
                    }
                }
                CHUNK_FDAT -> {
                    if (len < 4) return null
                    val cf = currentFrame ?: return null
                    if (!cf.isIdat) {
                        cf.dataChunks.add((dataOff + 4) to (len - 4))
                    }
                }
                CHUNK_IEND -> break
            }
            pos += 12 + len
        }

        if (ihdrDataOffset < 0 || numFrames <= 1 || !seenIdat || frames.size <= 1) return null
        val estimatedBytes = canvasW.toLong() * canvasH.toLong() * 4L * frames.size.toLong()
        if (estimatedBytes > MAX_DECODED_BYTES) return null

        val workBitmap = Bitmap.createBitmap(canvasW, canvasH, Bitmap.Config.ARGB_8888)
        val outFrames = ArrayList<BakeAnimatedFrame>(frames.size)
        var succeeded = false
        try {
            val workCanvas = Canvas(workBitmap)
            val srcPaint = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC) }
            val clearPaint = Paint().apply {
                color = Color.TRANSPARENT
                xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR)
            }
            val decodeOpts = BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 }

            for (fc in frames) {
                if (fc.dataChunks.isEmpty()) continue
                val framePng = buildSingleFramePng(bytes, ihdrDataOffset, sharedChunks, fc)
                val frameBmp = BitmapFactory.decodeByteArray(framePng, 0, framePng.size, decodeOpts) ?: return null
                var prevSnapshot: Bitmap? = null
                try {
                    if (fc.disposeOp == DISPOSE_PREVIOUS) {
                        prevSnapshot = workBitmap.copy(Bitmap.Config.ARGB_8888, false)
                    }
                    val dstRect = Rect(fc.xOffset, fc.yOffset, fc.xOffset + fc.width, fc.yOffset + fc.height)
                    if (fc.blendOp == BLEND_SOURCE) {
                        workCanvas.drawRect(dstRect, clearPaint)
                        workCanvas.drawBitmap(frameBmp, null, dstRect, srcPaint)
                    } else {
                        workCanvas.drawBitmap(frameBmp, null, dstRect, null)
                    }

                    val composed = workBitmap.copy(Bitmap.Config.ARGB_8888, false)
                    val den = if (fc.delayDen == 0) 100 else fc.delayDen
                    val delayMs = if (fc.delayNum == 0) 10L else ((fc.delayNum.toLong() * 1000L) / den.toLong()).coerceAtLeast(10L)
                    outFrames.add(BakeAnimatedFrame(composed, delayMs))

                    when (fc.disposeOp) {
                        DISPOSE_BACKGROUND -> workCanvas.drawRect(dstRect, clearPaint)
                        DISPOSE_PREVIOUS -> {
                            if (prevSnapshot != null) {
                                workCanvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
                                workCanvas.drawBitmap(prevSnapshot, 0f, 0f, null)
                            }
                        }
                    }
                } finally {
                    frameBmp.recycle()
                    prevSnapshot?.recycle()
                }
            }

            if (outFrames.size <= 1) return null
            succeeded = true
            return BakeAnimatedFrames(outFrames, canvasW, canvasH, numPlays)
        } finally {
            workBitmap.recycle()
            if (!succeeded) {
                for (f in outFrames) {
                    f.bitmap.recycle()
                }
            }
        }
    }

    private fun buildSingleFramePng(
        src: ByteArray,
        ihdrDataOffset: Int,
        sharedChunks: List<RawChunk>,
        fc: FrameControl,
    ): ByteArray {
        val out = ByteArrayOutputStream(1024)
        out.write(PNG_SIG)
        val ihdr = ByteArray(13)
        System.arraycopy(src, ihdrDataOffset, ihdr, 0, 13)
        writeIntBE(ihdr, 0, fc.width)
        writeIntBE(ihdr, 4, fc.height)
        writeChunk(out, CHUNK_IHDR, ihdr, 0, 13)
        for (c in sharedChunks) {
            writeChunk(out, c.type, src, c.offset, c.length)
        }
        for ((off, len) in fc.dataChunks) {
            writeChunk(out, CHUNK_IDAT, src, off, len)
        }
        writeChunk(out, CHUNK_IEND, ByteArray(0), 0, 0)
        return out.toByteArray()
    }

    private fun writeChunk(out: ByteArrayOutputStream, type: Int, data: ByteArray, offset: Int, length: Int) {
        val header = ByteArray(8)
        writeIntBE(header, 0, length)
        writeIntBE(header, 4, type)
        out.write(header)
        if (length > 0) out.write(data, offset, length)
        val crc = CRC32()
        crc.update(header, 4, 4)
        if (length > 0) crc.update(data, offset, length)
        val crcBytes = ByteArray(4)
        writeIntBE(crcBytes, 0, crc.value.toInt())
        out.write(crcBytes)
    }

    private fun hasPngSignature(bytes: ByteArray): Boolean {
        if (bytes.size < 8) return false
        for (i in 0 until 8) {
            if (bytes[i] != PNG_SIG[i]) return false
        }
        return true
    }

    private fun readIntBE(b: ByteArray, off: Int): Int =
        ((b[off].toInt() and 0xFF) shl 24) or
            ((b[off + 1].toInt() and 0xFF) shl 16) or
            ((b[off + 2].toInt() and 0xFF) shl 8) or
            (b[off + 3].toInt() and 0xFF)

    private fun readUShortBE(b: ByteArray, off: Int): Int =
        ((b[off].toInt() and 0xFF) shl 8) or (b[off + 1].toInt() and 0xFF)

    private fun writeIntBE(b: ByteArray, off: Int, v: Int) {
        b[off] = (v ushr 24).toByte()
        b[off + 1] = (v ushr 16).toByte()
        b[off + 2] = (v ushr 8).toByte()
        b[off + 3] = v.toByte()
    }
}
