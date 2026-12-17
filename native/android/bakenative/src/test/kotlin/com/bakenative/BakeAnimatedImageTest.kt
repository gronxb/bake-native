package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Looper
import android.util.Base64
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.time.Duration
import java.util.zip.CRC32

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeAnimatedImageTest {

    private fun solidPngBytes(width: Int, height: Int, color: Int): ByteArray {
        val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(color)
        val out = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
        bmp.recycle()
        return out.toByteArray()
    }

    private fun extractChunk(png: ByteArray, wantedType: String): ByteArray {
        val typeBytes = wantedType.toByteArray(Charsets.US_ASCII)
        var pos = 8
        while (pos + 12 <= png.size) {
            val len = ((png[pos].toInt() and 0xFF) shl 24) or
                ((png[pos + 1].toInt() and 0xFF) shl 16) or
                ((png[pos + 2].toInt() and 0xFF) shl 8) or
                (png[pos + 3].toInt() and 0xFF)
            if (png[pos + 4] == typeBytes[0] &&
                png[pos + 5] == typeBytes[1] &&
                png[pos + 6] == typeBytes[2] &&
                png[pos + 7] == typeBytes[3]
            ) {
                return png.copyOfRange(pos + 8, pos + 8 + len)
            }
            pos += 12 + len
        }
        error("Chunk $wantedType not found")
    }

    private fun writeIntBE(out: ByteArrayOutputStream, v: Int) {
        out.write((v ushr 24) and 0xFF)
        out.write((v ushr 16) and 0xFF)
        out.write((v ushr 8) and 0xFF)
        out.write(v and 0xFF)
    }

    private fun writeUShortBE(out: ByteArrayOutputStream, v: Int) {
        out.write((v ushr 8) and 0xFF)
        out.write(v and 0xFF)
    }

    private fun writeChunk(out: ByteArrayOutputStream, type: String, data: ByteArray) {
        val typeBytes = type.toByteArray(Charsets.US_ASCII)
        writeIntBE(out, data.size)
        out.write(typeBytes)
        out.write(data)
        val crc = CRC32()
        crc.update(typeBytes)
        crc.update(data)
        writeIntBE(out, crc.value.toInt())
    }

    private fun buildTwoFrameApng(width: Int, height: Int, color0: Int, color1: Int, delayMs: Int = 50): ByteArray {
        val png0 = solidPngBytes(width, height, color0)
        val png1 = solidPngBytes(width, height, color1)
        val ihdr = extractChunk(png0, "IHDR")
        val idat0 = extractChunk(png0, "IDAT")
        val idat1 = extractChunk(png1, "IDAT")

        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
        writeChunk(out, "IHDR", ihdr)

        val actl = ByteArrayOutputStream().apply {
            writeIntBE(this, 2) // num_frames
            writeIntBE(this, 0) // num_plays (infinite)
        }.toByteArray()
        writeChunk(out, "acTL", actl)

        fun fctl(seq: Int): ByteArray = ByteArrayOutputStream().apply {
            writeIntBE(this, seq)
            writeIntBE(this, width)
            writeIntBE(this, height)
            writeIntBE(this, 0) // x_offset
            writeIntBE(this, 0) // y_offset
            writeUShortBE(this, delayMs)
            writeUShortBE(this, 1000)
            write(0) // dispose_op = NONE
            write(0) // blend_op = SOURCE
        }.toByteArray()

        writeChunk(out, "fcTL", fctl(0))
        writeChunk(out, "IDAT", idat0)

        writeChunk(out, "fcTL", fctl(1))
        val fdat = ByteArrayOutputStream().apply {
            writeIntBE(this, 2) // sequence_number
            write(idat1)
        }.toByteArray()
        writeChunk(out, "fdAT", fdat)
        writeChunk(out, "IEND", ByteArray(0))
        return out.toByteArray()
    }

    @Test
    fun decodesAndAdvancesTwoFrameApng() {
        val apng = buildTwoFrameApng(8, 8, Color.RED, Color.BLUE, delayMs = 60)
        assertTrue(BakeAnimatedImageDecoder.isApng(apng))
        val decoded = BakeAnimatedImageDecoder.decodeApng(apng)
        assertNotNull(decoded)
        assertEquals(2, decoded!!.frames.size)
        assertEquals(Color.RED, decoded.frames[0].bitmap.getPixel(4, 4))
        assertEquals(Color.BLUE, decoded.frames[1].bitmap.getPixel(4, 4))

        val drawable = decoded.createDrawable()
        drawable.setBounds(0, 0, 8, 8)
        drawable.start()
        assertTrue(drawable.isRunning)
        assertEquals(0, drawable.currentFrameIndex)

        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(70))
        assertEquals(1, drawable.currentFrameIndex)

        val bmp = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888)
        drawable.draw(Canvas(bmp))
        assertEquals(Color.BLUE, bmp.getPixel(4, 4))
        drawable.stop()
        assertFalse(drawable.isRunning)
    }

    @Test
    fun bakeImageViewPlaysAndStopsApngAcrossAttachDetach() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val container = FrameLayout(activity)
        activity.setContentView(container)
        val img = BakeImageView(activity)
        container.addView(img)
        img.applyFrame(0, 0, 16, 16)

        val apng = buildTwoFrameApng(8, 8, Color.GREEN, Color.MAGENTA, delayMs = 40)
        val uri = "data:image/png;base64," + Base64.encodeToString(apng, Base64.NO_WRAP)
        img.applySource(uri, 0)

        val d = img.drawable as? BakeAnimatedDrawable
        assertNotNull(d)
        assertTrue(d!!.isRunning)

        container.removeView(img)
        assertFalse(d.isRunning)
    }

    @Test
    fun textMeasurerCountsHardNewlinesForPreLineText() {
        val measurer = BakeTextMeasurer(density = 2f)
        fun unpackH(packed: Long): Float = java.lang.Float.intBitsToFloat((packed and 0xFFFFFFFFL).toInt())

        val single = unpackH(measurer.measure("Hello", 16f, 400, 0, 300f))
        val twoLines = unpackH(measurer.measure("Hello\nWorld", 16f, 400, 0, 300f))
        val threeLines = unpackH(measurer.measure("One\nTwo\nThree", 16f, 400, 0, 300f))
        val clampedTwo = unpackH(measurer.measure("One\nTwo\nThree", 16f, 400, 2, 300f))
        val clampedOne = unpackH(measurer.measure("Hello\nWorld", 16f, 400, 1, 300f))

        assertEquals(single * 2f, twoLines, 0.01f)
        assertEquals(single * 3f, threeLines, 0.01f)
        assertEquals(single * 2f, clampedTwo, 0.01f)
        assertEquals(single, clampedOne, 0.01f)
    }

    @Test
    fun bakeTextDrawsStrikethroughPixelsAcrossSpaces() {
        val ctx = RuntimeEnvironment.getApplication()
        val plain = BakeText(ctx)
        val struck = BakeText(ctx)
        plain.applyFrame(0, 0, 120, 40)
        struck.applyFrame(0, 0, 120, 40)
        // Use spaces so only the strikethrough line can produce dark ink in the middle of the box.
        plain.applyText("      ", Color.BLACK, 20f, 400, 1, 0, textDecoration = 0)
        struck.applyText("      ", Color.BLACK, 20f, 400, 1, 0, textDecoration = 2)

        val bmpPlain = Bitmap.createBitmap(120, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        val bmpStruck = Bitmap.createBitmap(120, 40, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        plain.draw(Canvas(bmpPlain))
        struck.draw(Canvas(bmpStruck))

        fun countNonWhite(b: Bitmap): Int {
            var n = 0
            for (y in 0 until b.height) {
                for (x in 0 until b.width) {
                    if (b.getPixel(x, y) != Color.WHITE) n++
                }
            }
            return n
        }

        assertEquals(0, countNonWhite(bmpPlain))
        assertTrue("Expected strikethrough line to paint pixels", countNonWhite(bmpStruck) > 10)
    }

    @Test
    fun cachedSvgImageAppliesDrawableWhenFrameAlreadyMatchesRasterSize() {
        val ctx = RuntimeEnvironment.getApplication()
        val img = BakeImageView(ctx)
        img.applyFrame(0, 0, 24, 24)

        val src = "data:image/svg+xml,<svg viewBox='0 0 24 24'><rect width='24' height='24' fill='red'/></svg>"
        val cacheKey = "||$src"
        val bmp = Bitmap.createBitmap(24, 24, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.RED) }
        BakeImageLoader.bitmapCache.put(cacheKey, bmp)
        BakeImageLoader.svgXmlCache.put(cacheKey, "<svg viewBox='0 0 24 24'><rect width='24' height='24' fill='red'/></svg>")
        BakeImageLoader.naturalSizeCache[cacheKey] = 24f to 24f

        img.applySource(src, 0)
        assertNotNull("SVG <img> must attach its rasterized drawable even when frame already matches", img.drawable)

        val out = Bitmap.createBitmap(24, 24, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        img.draw(Canvas(out))
        assertEquals(Color.RED, out.getPixel(12, 12))
    }
}
