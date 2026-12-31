package com.bakenative

import android.graphics.Bitmap
import android.net.Uri
import android.os.Looper
import android.widget.VideoView
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** A `file:` source of a view is a URL: an encoded name finds its file, and a raw `#` says what to write. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FileAddressSourceTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val events = mutableListOf<Pair<String, Any?>>()
    private val host = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { _, type, _, extra -> events.add(type to extra) },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    private fun picture(): File {
        // Windows forbids a literal '?' in a file name. Keep it on Unix and use a literal escape on Windows.
        val file = File(folder.root, if (File.separatorChar == '\\') "a#b%3Fc%d é 한.png" else "a#b?c%d é 한.png")
        file.outputStream().use { Bitmap.createBitmap(6, 4, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) }
        return file
    }

    private fun address(file: File) = "file://" + Uri.encode(file.toURI().path, "/")

    private fun show(source: String) {
        val view = host.createView(VIEW_KIND_IMAGE) as BakeImageView
        host.setFrame(view, 0f, 0f, 30f, 30f)
        host.setHandlers(view, 7L, HANDLER_LOAD)
        view.applySource(source, 0)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun anImageReadsTheEncodedAddressOfItsFile() {
        show(address(picture()))
        assertEquals(listOf("load"), events.map { it.first })
    }

    @Test
    fun anImageSaysHowToWriteARefusedAddress() {
        show("file:///r/a#b.png")
        assertEquals(listOf("error"), events.map { it.first })
        assertTrue("${events[0].second}", "${events[0].second}".contains("%23"))
    }

    private fun play(source: String): Pair<Uri?, String?> {
        val view = BakeVideoView(RuntimeEnvironment.getApplication())
        var error: String? = null
        view.setMediaEventHandler { type, detail -> if (type == "error") error = "$detail" }
        view.applyVideoPayload(JSONObject(mapOf("src" to source, "controls" to false)).toString())
        val player = (0 until view.childCount).map(view::getChildAt).filterIsInstance<VideoView>().single()
        return shadowOf(player).videoURIString?.let(Uri::parse) to error
    }

    @Test
    fun aVideoPlaysTheFileOfItsAddress() {
        val file = File(folder.root, "a#b.mp4")
        val (uri, error) = play(address(file))
        assertEquals(null, error)
        assertEquals(Uri.fromFile(file), uri)
        // Robolectric stores only the string. A Windows drive becomes the authority on API 28
        // and a path with a leading slash on API 34 when that string is parsed again.
        val path = if (File.separatorChar == '\\') {
            uri?.schemeSpecificPart?.removePrefix("//")?.removePrefix("/")
        } else uri?.path
        assertEquals(file.path, path)
    }

    @Test
    fun aVideoSaysHowToWriteARefusedAddress() {
        val (address, error) = play("file:///r/a#b.mp4")
        assertEquals(null, address)
        assertTrue("$error", "$error".contains("%23"))
    }
}
