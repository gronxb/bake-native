@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package com.bakenative.registrymodules

import android.app.Activity
import android.view.ViewGroup
import bakenative.app.audio.AudioModule
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/** The end of a root frees the microphone, with no JavaScript to ask for it (#715). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AudioRootEndTest {
    private class Recorder(private val failingStop: Boolean = false) : AudioModule.RecorderHandle {
        val stops = AtomicInteger()
        val releases = AtomicInteger()
        override fun stop() {
            stops.incrementAndGet()
            if (failingStop) throw IllegalStateException("stop failed")
        }
        override fun release() { releases.incrementAndGet() }
    }

    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    private fun audio(open: (File) -> AudioModule.RecorderHandle) = AudioModule(
        context = activity,
        playerFactory = { _, _, _ -> error("no playback in this test") },
        recorderFactory = open,
        cacheDirProvider = { activity.cacheDir },
    )

    private fun freed(recorder: Recorder) = settles { recorder.releases.get() > 0 }

    @Test fun closingTheRootStopsTheRecording() {
        val recorder = Recorder()
        val module = audio { recorder }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")
        assertEquals(0, recorder.releases.get())

        root.destroy()

        assertTrue("the microphone is still open", freed(recorder))
        assertEquals(1, recorder.stops.get())
    }

    /** The system detaches the view when it destroys the Activity; the host app calls nothing. */
    @Test fun leavingTheWindowStopsTheRecording() {
        val recorder = Recorder()
        val module = audio { recorder }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")

        (root.parent as ViewGroup).removeView(root)

        assertTrue("the microphone is still open", freed(recorder))
    }

    @Test fun closingTwiceStopsOnce() {
        val recorder = Recorder()
        val module = audio { recorder }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")

        root.destroy()
        root.destroy()

        assertTrue("the microphone is still open", freed(recorder))
        settles(300) { recorder.releases.get() > 1 }
        assertEquals(1, recorder.stops.get())
        assertEquals(1, recorder.releases.get())
    }

    /** Nobody is left who could be told where the file is. */
    @Test fun theUnfinishedRecordingIsDeleted() {
        val recorder = Recorder()
        var file: File? = null
        val module = audio { output ->
            output.writeText("half a recording")
            file = output
            recorder
        }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")
        assertTrue(file!!.exists())

        root.destroy()

        assertTrue("the unfinished recording is still there", settles { !file!!.exists() })
    }

    /** What the app did receive is the app's: closing the root leaves it alone. */
    @Test fun aFinishedRecordingStays() {
        var file: File? = null
        val module = audio { output ->
            output.writeText("a recording")
            file = output
            Recorder()
        }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")
        module.invokeAsync("stopRecording")

        root.destroy()

        settles(300) { !file!!.exists() }
        assertTrue(file!!.exists())
    }

    @Test fun aRecorderThatFailsToStopIsFreed() {
        val recorder = Recorder(failingStop = true)
        val module = audio { recorder }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")

        root.destroy()

        assertTrue("the microphone is still open", freed(recorder))
    }

    @Test fun anotherRootKeepsItsRecording() {
        val closing = Recorder()
        val staying = Recorder()
        val first = audio { closing }
        val second = audio { staying }
        val root = rootIn(activity).apply { registerModule(first) }
        val other = rootIn(activity).apply { registerModule(second) }
        first.invokeAsync("startRecording")
        second.invokeAsync("startRecording")

        root.destroy()

        assertTrue("the microphone is still open", freed(closing))
        assertEquals(0, staying.stops.get())
        assertEquals(0, staying.releases.get())
        second.invokeAsync("stopRecording")
        assertEquals(1, staying.releases.get())
        other.destroy()
    }

    /** `startRecording` opens the recorder on a module thread, so the root can end before it is open. */
    @Test fun aRecorderThatOpensAfterTheRootClosedIsFreed() {
        val opening = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val recorder = Recorder()
        val module = audio {
            opening.countDown()
            closed.await(5, TimeUnit.SECONDS)
            recorder
        }
        val root = rootIn(activity).apply { registerModule(module) }
        val call = thread { runCatching { module.invokeAsync("startRecording") } }
        assertTrue(opening.await(5, TimeUnit.SECONDS))

        root.destroy()
        closed.countDown()
        call.join(5_000)

        assertTrue("the microphone is still open", freed(recorder))
    }
}
