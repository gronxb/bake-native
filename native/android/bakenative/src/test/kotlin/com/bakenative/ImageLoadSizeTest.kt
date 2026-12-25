package com.bakenative

import android.graphics.Bitmap
import android.os.Looper
import android.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * HTML: `naturalWidth` and `naturalHeight` are the size of the file in CSS px. The host sends them with
 * `load`; neither the box of the view nor the density of the screen changes them.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ImageLoadSizeTest {
    private val events = mutableListOf<Pair<String, Any?>>()
    private val host = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { _, type, _, extra -> events.add(type to extra) },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Before
    fun emptyCaches() {
        BakeImageLoader.bitmapCache.evictAll()
        BakeImageLoader.svgXmlCache.evictAll()
        BakeImageLoader.naturalSizeCache.clear()
    }

    private fun png(width: Int, height: Int): String {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        return "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    private fun image(): BakeImageView {
        val view = host.createView(VIEW_KIND_IMAGE) as BakeImageView
        host.setFrame(view, 0f, 0f, 30f, 30f)
        return view
    }

    private fun listen(view: BakeImageView) = host.setHandlers(view, 7L, HANDLER_LOAD)
    private fun show(view: BakeImageView, src: String) {
        view.applySource(src, 0)
        shadowOf(Looper.getMainLooper()).idle()
    }

    /** The sizes that `load` carried, in order. */
    private fun sizes(): List<Pair<Double, Double>?> = events.map { (type, extra) ->
        assertEquals("load", type)
        (extra as? String)?.let(::JSONObject)?.let { it.getDouble("naturalWidth") to it.getDouble("naturalHeight") }
    }

    @Test
    fun loadCarriesTheSizeOfTheFile() {
        val view = image()
        listen(view)
        show(view, png(60, 40))
        assertEquals(listOf(60.0 to 40.0), sizes())
    }

    @Test
    fun aHandlerThatComesAfterThePictureHearsItsSize() {
        val view = image()
        show(view, png(60, 40))
        assertEquals(emptyList<Any>(), events)
        listen(view)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(60.0 to 40.0), sizes())
    }

    @Test
    fun aHandlerThatComesBeforeTheReportOfThePictureHearsItOnce() {
        val view = image()
        view.applySource(png(60, 40), 0)
        listen(view)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(60.0 to 40.0), sizes())
    }

    @Test
    fun aHandlerThatComesDuringTheDownloadHearsItOnce() {
        val file = Base64.decode(png(60, 40).substringAfter(','), Base64.NO_WRAP)
        val mayAnswer = CountDownLatch(1)
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            thread {
                server.accept().use { client ->
                    val request = client.getInputStream().bufferedReader()
                    while (!request.readLine().isNullOrEmpty()) Unit
                    mayAnswer.await(10, TimeUnit.SECONDS)
                    val head = "HTTP/1.1 200 OK\r\nContent-Length: ${file.size}\r\nConnection: close\r\n\r\n"
                    client.getOutputStream().write(head.toByteArray() + file)
                }
            }
            val view = image()
            show(view, "http://127.0.0.1:${server.localPort}/a.png")
            listen(view)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals("SETUP: still loading", emptyList<Any>(), events)
            mayAnswer.countDown()
            val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
            while (events.isEmpty() && System.nanoTime() < end) {
                shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(5)
            }
            listen(view)
            shadowOf(Looper.getMainLooper()).idle()
        }
        assertEquals(listOf(60.0 to 40.0), sizes())
    }

    @Test
    fun aSecondPictureInTheSameImageHasItsOwnSize() {
        val view = image()
        listen(view)
        show(view, png(60, 40))
        show(view, png(7, 9))
        assertEquals(listOf(60.0 to 40.0, 7.0 to 9.0), sizes())
    }

    @Test
    fun aPictureFromTheCacheHasTheSameSize() {
        val src = png(60, 40)
        show(image(), src)
        val second = image()
        listen(second)
        show(second, src)
        assertEquals(listOf(60.0 to 40.0), sizes())
    }

    /** The Rust core draws an SVG, and no host test has it: the picture comes from the caches, in 3 pixels for each px. */
    @Test
    fun aDrawnSvgHasTheSizeThatItsFileNames() {
        val xml = "<svg xmlns='http://www.w3.org/2000/svg' width='60' height='40'/>"
        val src = "data:image/svg+xml,$xml"
        val drawn = BakeSvgParser.computeSvgRasterDimensions(xml, 0, 0, 3f)
        assertEquals("SETUP: the pixels are not the size", 180 to 120, drawn.widthPx to drawn.heightPx)
        val key = BakeImageLayoutMath.imageCacheKey(null, null, src)
        BakeImageLoader.svgXmlCache.put(key, xml)
        BakeImageLoader.naturalSizeCache[key] = drawn.naturalWidthDp to drawn.naturalHeightDp
        BakeImageLoader.bitmapCache.put(key, Bitmap.createBitmap(180, 120, Bitmap.Config.ARGB_8888))
        val view = image()
        listen(view)
        show(view, src)
        assertEquals(listOf(60.0 to 40.0), sizes())
    }

    @Test
    fun aPictureThatFailsKeepsItsMessage() {
        val view = image()
        listen(view)
        show(view, png(60, 40))
        events.clear()
        show(view, "asset://does-not-exist.png")
        val (type, extra) = events.single()
        assertEquals("error", type)
        assertNull(runCatching { JSONObject(extra as String) }.getOrNull())
    }
}
