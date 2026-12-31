@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package bakenative.app.audio

import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import com.bakenative.modules.subscribe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Audio.kt's members as JS calls them (`invokeAsync` / `subscribe`), over fake player/recorder
 * handles standing in for MediaPlayer/MediaRecorder.
 */
class AudioTest {
    private class FakePlayer(var currentVolume: Float, val isLooping: Boolean) : AudioModule.PlayerHandle {
        override var isPlaying: Boolean = false
        override var currentPositionMs: Int = 0
        override var durationMs: Int = 10_000
        var released = false

        override fun start() { isPlaying = true }
        override fun pause() { isPlaying = false }
        override fun seekTo(ms: Int) { currentPositionMs = ms }
        override fun setVolume(volume: Float) { currentVolume = volume }
        override fun release() { isPlaying = false; released = true }
    }

    private class FakeRecorder : AudioModule.RecorderHandle {
        var stopped = false
        var released = false
        override fun stop() { stopped = true }
        override fun release() { released = true }
    }

    private var lastPlayer: FakePlayer? = null
    private var lastSource: String? = null
    private var lastRecorder: FakeRecorder? = null
    private val cacheDir = File(System.getProperty("java.io.tmpdir") ?: "/tmp")

    private fun module(
        onRecord: ((File) -> AudioModule.RecorderHandle)? = null,
    ): AudioModule = AudioModule(
        context = null,
        playerFactory = { source, vol, loop ->
            lastSource = source
            FakePlayer(vol, loop).also { lastPlayer = it }
        },
        recorderFactory = { file ->
            onRecord?.invoke(file) ?: FakeRecorder().also { lastRecorder = it }
        },
        cacheDirProvider = { cacheDir },
    )

    private fun code(block: () -> Unit): String =
        assertThrows(BakeNativeModuleError::class.java) { block() }.code

    @Test fun idleStatusAndIdleErrors() {
        val m = module()
        @Suppress("UNCHECKED_CAST")
        val status = m.invokeAsync("getStatus") as Map<String, Any?>
        assertEquals(false, status["isLoaded"])
        assertEquals(false, status["isPlaying"])
        assertEquals(1.0, status["volume"])
        assertEquals(false, status["isLooping"])

        m.invokeAsync("pause")
        m.invokeAsync("stop")
        m.invokeAsync("unload")

        assertEquals("E_FAILED", code { m.invokeAsync("play") })
        assertEquals("E_FAILED", code { m.invokeAsync("seek", 1.0) })
        assertEquals("E_FAILED", code { m.invokeAsync("stopRecording") })
    }

    @Test fun playbackLifecycleVolumeSeekAndUnload() {
        val m = module()
        @Suppress("UNCHECKED_CAST")
        val loaded = m.invokeAsync(
            "load",
            "https://example.com/song.mp3",
            mapOf("isLooping" to true, "volume" to 0.5),
        ) as Map<String, Any?>
        assertEquals(true, loaded["isLoaded"])
        assertEquals(true, loaded["isLooping"])
        assertEquals(0.5, loaded["volume"] as Double, 0.001)
        assertEquals(10.0, loaded["durationSeconds"] as Double, 0.001)

        m.invokeAsync("play")
        assertTrue(lastPlayer!!.isPlaying)

        m.invokeAsync("seek", 2.5)
        assertEquals(2500, lastPlayer!!.currentPositionMs)

        m.invokeAsync("setVolume", 0.25)
        assertEquals(0.25f, lastPlayer!!.currentVolume, 0.001f)

        m.invokeAsync("pause")
        assertEquals(false, lastPlayer!!.isPlaying)

        m.invokeAsync("stop")
        assertEquals(0, lastPlayer!!.currentPositionMs)

        m.invokeAsync("unload")
        assertTrue(lastPlayer!!.released)

        @Suppress("UNCHECKED_CAST")
        val after = m.invokeAsync("getStatus") as Map<String, Any?>
        assertEquals(false, after["isLoaded"])
        assertEquals(false, after["isLooping"])
    }

    @Test fun badArgumentsFailClosed() {
        val m = module()
        assertEquals("E_ARGUMENT", code { m.invokeAsync("load", "") })
        assertEquals("E_ARGUMENT", code { m.invokeAsync("load", "   ") })
        for (badVol in listOf(-0.1, 1.1, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("setVolume", badVol) })
            assertEquals("E_ARGUMENT", code { m.invokeAsync("load", "https://example.com/a.mp3", mapOf("volume" to badVol)) })
        }
        for (badSec in listOf(-1.0, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertEquals("E_ARGUMENT", code { m.invokeAsync("seek", badSec) })
        }
    }

    @Test fun thePlayerGetsThePathOfAFileAddress() {
        val m = module()
        for ((uri, source) in listOf(
            "file:///r/a%23b%3Fc%25d%20%C3%A9%20%ED%95%9C.m4a" to "/r/a#b?c%d é 한.m4a",
            "file:/r/a b.m4a" to "/r/a b.m4a",
            "/r/a#b.m4a" to "/r/a#b.m4a",
            " https://example.com/a#b.mp3 " to "https://example.com/a#b.mp3",
            "content://media/1" to "content://media/1",
        )) {
            m.invokeAsync("load", uri)
            assertEquals(source, lastSource)
        }
        for (bad in listOf("file:///r/a#b.m4a", "file:///r/a.m4a ", "file://host/a.m4a")) {
            assertEquals(bad, "E_ARGUMENT", code { m.invokeAsync("load", bad) })
        }
    }

    @Test fun recordingLifecycleAndPermissionDenied() {
        val m = module()
        m.invokeAsync("startRecording")
        @Suppress("UNCHECKED_CAST")
        val rec = m.invokeAsync("stopRecording") as Map<String, Any?>
        assertTrue(lastRecorder!!.stopped)
        assertTrue(lastRecorder!!.released)
        assertTrue((rec["uri"] as String).startsWith("file:///"))
        assertTrue((rec["durationSeconds"] as Double) >= 0.0)
        assertEquals("E_FAILED", code { m.invokeAsync("stopRecording") })

        val denied = module(onRecord = { throw SecurityException("no mic") })
        assertEquals("E_PERMISSION", code { denied.invokeAsync("startRecording") })
    }

    @Test fun statusSubscriptionEmitsAndCancels() {
        val m = module()
        val latch = CountDownLatch(1)
        val sub = m.subscribe("onStatusUpdate") { payload ->
            if (payload is Map<*, *> && payload["isLoaded"] == false) latch.countDown()
        }
        assertTrue("expected onStatusUpdate emission", latch.await(2, TimeUnit.SECONDS))
        sub.cancel()
    }
}
