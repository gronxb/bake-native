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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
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

    private data class FrameSpec(
        val w: Int,
        val h: Int,
        val x: Int,
        val y: Int,
        val color: Int,
        val delayMs: Int = 50,
        val disposeOp: Int = 0,
        val blendOp: Int = 0,
    )

    private fun buildApng(
        canvasW: Int,
        canvasH: Int,
        frames: List<FrameSpec>,
        numPlays: Int = 0,
        defaultIdatBeforeFirstFctl: Int? = null,
    ): ByteArray {
        val canvasPng = solidPngBytes(canvasW, canvasH, defaultIdatBeforeFirstFctl ?: frames[0].color)
        val ihdr = extractChunk(canvasPng, "IHDR")
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
        writeChunk(out, "IHDR", ihdr)
        val actl = ByteArrayOutputStream().apply {
            writeIntBE(this, frames.size)
            writeIntBE(this, numPlays)
        }.toByteArray()
        writeChunk(out, "acTL", actl)

        var seq = 0
        fun fctlChunk(spec: FrameSpec): ByteArray = ByteArrayOutputStream().apply {
            writeIntBE(this, seq++)
            writeIntBE(this, spec.w)
            writeIntBE(this, spec.h)
            writeIntBE(this, spec.x)
            writeIntBE(this, spec.y)
            writeUShortBE(this, spec.delayMs)
            writeUShortBE(this, 1000)
            write(spec.disposeOp)
            write(spec.blendOp)
        }.toByteArray()

        if (defaultIdatBeforeFirstFctl != null) {
            writeChunk(out, "IDAT", extractChunk(canvasPng, "IDAT"))
        }

        for ((idx, spec) in frames.withIndex()) {
            writeChunk(out, "fcTL", fctlChunk(spec))
            val frameIdat = extractChunk(solidPngBytes(spec.w, spec.h, spec.color), "IDAT")
            if (idx == 0 && defaultIdatBeforeFirstFctl == null) {
                writeChunk(out, "IDAT", frameIdat)
            } else {
                val fdat = ByteArrayOutputStream().apply {
                    writeIntBE(this, seq++)
                    write(frameIdat)
                }.toByteArray()
                writeChunk(out, "fdAT", fdat)
            }
        }
        writeChunk(out, "IEND", ByteArray(0))
        return out.toByteArray()
    }

    @Test
    fun decodesAndAdvancesTwoFrameApngWithVisibilityToggle() {
        val apng = buildApng(
            8, 8,
            listOf(
                FrameSpec(8, 8, 0, 0, Color.RED, delayMs = 60),
                FrameSpec(8, 8, 0, 0, Color.BLUE, delayMs = 60),
            ),
        )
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

        // Pausing via setVisible(false) stops advancing until made visible again.
        drawable.setVisible(false, false)
        assertFalse(drawable.isRunning)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(120))
        assertEquals(0, drawable.currentFrameIndex)

        drawable.setVisible(true, false)
        assertTrue(drawable.isRunning)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(70))
        assertEquals(1, drawable.currentFrameIndex)

        val bmp = Bitmap.createBitmap(8, 8, Bitmap.Config.ARGB_8888)
        drawable.draw(Canvas(bmp))
        assertEquals(Color.BLUE, bmp.getPixel(4, 4))
        drawable.stop()
        assertFalse(drawable.isRunning)
    }

    @Test
    fun apngCompositingSupportsSubRectDisposeBackgroundDisposePreviousAndBlendOver() {
        // Frame 0: full red canvas, DISPOSE_NONE
        // Frame 1: 4x4 green at (2,2), DISPOSE_BACKGROUND (clears (2,2)-(6,6) after frame 1)
        // Frame 2: 4x4 translucent blue over cleared region, DISPOSE_PREVIOUS
        // Frame 3: 2x2 white at (0,0) with BLEND_OVER on top of restored frame 1's post-dispose state
        val semiBlue = Color.argb(128, 0, 0, 255)
        val apng = buildApng(
            8, 8,
            listOf(
                FrameSpec(8, 8, 0, 0, Color.RED, disposeOp = 0, blendOp = 0),
                FrameSpec(4, 4, 2, 2, Color.GREEN, disposeOp = 1, blendOp = 0),
                FrameSpec(4, 4, 2, 2, semiBlue, disposeOp = 2, blendOp = 1),
                FrameSpec(2, 2, 0, 0, Color.WHITE, disposeOp = 0, blendOp = 1),
            ),
        )
        val decoded = BakeAnimatedImageDecoder.decodeApng(apng)
        assertNotNull(decoded)
        assertEquals(4, decoded!!.frames.size)

        // Frame 0: solid red everywhere.
        assertEquals(Color.RED, decoded.frames[0].bitmap.getPixel(4, 4))
        // Frame 1: green inside sub-rect (2..5, 2..5), red outside.
        assertEquals(Color.GREEN, decoded.frames[1].bitmap.getPixel(4, 4))
        assertEquals(Color.RED, decoded.frames[1].bitmap.getPixel(0, 0))
        // Frame 2: frame 1 disposed its sub-rect to transparent, then semi-blue blended over transparent.
        assertEquals(Color.RED, decoded.frames[2].bitmap.getPixel(0, 0))
        assertTrue(Color.alpha(decoded.frames[2].bitmap.getPixel(4, 4)) in 120..136)
        assertTrue(Color.blue(decoded.frames[2].bitmap.getPixel(4, 4)) > 200)
        // Frame 3: DISPOSE_PREVIOUS reverted frame 2 so (4,4) is transparent again, and (0,0) is white.
        assertEquals(Color.TRANSPARENT, decoded.frames[3].bitmap.getPixel(4, 4))
        assertEquals(Color.WHITE, decoded.frames[3].bitmap.getPixel(0, 0))
        assertEquals(Color.RED, decoded.frames[3].bitmap.getPixel(7, 7))
    }

    @Test
    fun apngSkipsDefaultIdatBeforeFirstFctlAndHonorsFiniteNumPlays() {
        val apng = buildApng(
            8, 8,
            frames = listOf(
                FrameSpec(8, 8, 0, 0, Color.GREEN, delayMs = 30),
                FrameSpec(8, 8, 0, 0, Color.YELLOW, delayMs = 30),
            ),
            numPlays = 1,
            defaultIdatBeforeFirstFctl = Color.RED,
        )
        val decoded = BakeAnimatedImageDecoder.decodeApng(apng)
        assertNotNull(decoded)
        assertEquals(2, decoded!!.frames.size)
        assertEquals(1, decoded.repeatCount)
        assertEquals(Color.GREEN, decoded.frames[0].bitmap.getPixel(4, 4))
        assertEquals(Color.YELLOW, decoded.frames[1].bitmap.getPixel(4, 4))

        val drawable = decoded.createDrawable()
        drawable.start()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(40))
        assertEquals(1, drawable.currentFrameIndex)
        assertTrue(drawable.isRunning)
        // Completing the 1st play stops on the last frame.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(40))
        assertEquals(1, drawable.currentFrameIndex)
        assertFalse(drawable.isRunning)
    }

    @Test
    fun malformedOrOverflowingApngReturnsNullSafely() {
        // Truncated PNG header
        assertNull(BakeAnimatedImageDecoder.decodeApng(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47)))

        // Craft fcTL with xOffset = Int.MAX_VALUE to ensure Long overflow check rejects it.
        val base = solidPngBytes(8, 8, Color.RED)
        val ihdr = extractChunk(base, "IHDR")
        val idat = extractChunk(base, "IDAT")
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
        writeChunk(out, "IHDR", ihdr)
        writeChunk(out, "acTL", ByteArrayOutputStream().apply { writeIntBE(this, 2); writeIntBE(this, 0) }.toByteArray())
        val badFctl = ByteArrayOutputStream().apply {
            writeIntBE(this, 0)
            writeIntBE(this, 4)
            writeIntBE(this, 4)
            writeIntBE(this, Int.MAX_VALUE) // xOffset overflow
            writeIntBE(this, 0)
            writeUShortBE(this, 50)
            writeUShortBE(this, 1000)
            write(0)
            write(0)
        }.toByteArray()
        writeChunk(out, "fcTL", badFctl)
        writeChunk(out, "IDAT", idat)
        writeChunk(out, "IEND", ByteArray(0))
        assertNull(BakeAnimatedImageDecoder.decodeApng(out.toByteArray()))
    }

    @Test
    fun animatedWebpDetectionUsesVp8xAnimationBitEvenWithLargeIccp() {
        fun makeVp8xWebp(flags: Int, iccpSize: Int = 512): ByteArray {
            val out = ByteArrayOutputStream()
            out.write("RIFF".toByteArray(Charsets.US_ASCII))
            out.write(ByteArray(4)) // file size placeholder
            out.write("WEBP".toByteArray(Charsets.US_ASCII))
            out.write("VP8X".toByteArray(Charsets.US_ASCII))
            out.write(byteArrayOf(10, 0, 0, 0)) // VP8X payload size = 10
            out.write(flags and 0xFF) // byte 20: flags (bit 1 = 0x02 animation)
            out.write(ByteArray(9))
            if (iccpSize > 0) {
                out.write("ICCP".toByteArray(Charsets.US_ASCII))
                out.write(ByteArray(4 + iccpSize))
            }
            return out.toByteArray()
        }

        assertTrue(BakeAnimatedImageDecoder.isAnimatedGifOrWebp(makeVp8xWebp(flags = 0x22, iccpSize = 1024)))
        assertFalse(BakeAnimatedImageDecoder.isAnimatedGifOrWebp(makeVp8xWebp(flags = 0x20, iccpSize = 1024)))
    }

    @Test
    fun bakeImageViewPlaysAndStopsApngAcrossAttachDetach() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val container = FrameLayout(activity)
        activity.setContentView(container)
        val img = BakeImageView(activity)
        container.addView(img)
        img.applyFrame(0, 0, 16, 16)

        val apng = buildApng(
            8, 8,
            listOf(
                FrameSpec(8, 8, 0, 0, Color.GREEN, delayMs = 40),
                FrameSpec(8, 8, 0, 0, Color.MAGENTA, delayMs = 40),
            ),
        )
        val uri = "data:image/png;base64," + Base64.encodeToString(apng, Base64.NO_WRAP)
        img.applySource(uri, 0)

        val d = img.drawable as? BakeAnimatedDrawable
        assertNotNull(d)
        assertTrue(d!!.isRunning)

        container.removeView(img)
        assertFalse(d.isRunning)
    }
}
