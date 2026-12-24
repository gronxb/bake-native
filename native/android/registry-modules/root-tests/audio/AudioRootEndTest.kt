@file:OptIn(com.bakenative.BakeNativeTestingApi::class)

package com.bakenative.registrymodules

import android.app.Activity
import android.view.ViewGroup
import bakenative.app.audio.AudioModule
import com.bakenative.modules.BakeNativeModuleError
import com.bakenative.modules.invokeAsync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
    private class Recorder(
        private val failingStop: Boolean = false,
        private val mayRelease: CountDownLatch = CountDownLatch(0),
    ) : AudioModule.RecorderHandle {
        val stops = AtomicInteger()
        val releases = AtomicInteger()
        override fun stop() {
            stops.incrementAndGet()
            if (failingStop) throw IllegalStateException("stop failed")
        }
        override fun release() {
            mayRelease.await(20, TimeUnit.SECONDS)
            releases.incrementAndGet()
        }
    }

    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    private fun audio(
        play: () -> AudioModule.PlayerHandle = { error("no playback in this test") },
        open: (File) -> AudioModule.RecorderHandle,
    ) = AudioModule(
        context = activity,
        playerFactory = { _, _, _ -> play() },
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

    /** Only the running recording's own file goes: not an earlier one, and nothing else in the folder. */
    @Test fun onlyTheRunningRecordingIsDeleted() {
        val files = mutableListOf<File>()
        val module = audio { output ->
            assertFalse("the recorder must get a new file", output.exists())
            output.writeText("a recording")
            files += output
            Recorder()
        }
        val unrelated = File(activity.cacheDir, "bakenative-recording-of-the-app.m4a").apply { writeText("the app's") }
        val root = rootIn(activity).apply { registerModule(module) }
        module.invokeAsync("startRecording")
        module.invokeAsync("stopRecording")
        module.invokeAsync("startRecording")

        root.destroy()

        assertTrue("the unfinished recording is still there", settles { !files[1].exists() })
        assertTrue(files[0].exists())
        assertEquals("the app's", unrelated.readText())
    }

    /** Runs `startRecording` as JavaScript's call does: away from the main thread. */
    private class Start(module: AudioModule) {
        @Volatile var error: Throwable? = null
        private val call = thread {
            try {
                module.invokeAsync("startRecording")
            } catch (failure: Throwable) {
                error = failure
            }
        }
        fun ends(limitMs: Long = 10_000): Boolean {
            call.join(limitMs)
            return !call.isAlive
        }
    }

    @Test fun aNewScreenWaitsForTheClosingOne() {
        val mayRelease = CountDownLatch(1)
        val closing = Recorder(mayRelease = mayRelease)
        val old = audio { closing }
        val oldReleasesAtOpen = AtomicInteger(-1)
        val new = audio { oldReleasesAtOpen.set(closing.releases.get()); Recorder() }
        val root = rootIn(activity).apply { registerModule(old) }
        try {
            old.invokeAsync("startRecording")
            root.destroy()
            val start = Start(new)
            assertFalse("the new recorder did not wait", start.ends(limitMs = 300))
            assertEquals(-1, oldReleasesAtOpen.get())

            mayRelease.countDown()

            assertTrue(start.ends())
            assertNull(start.error)
            assertEquals("opened while the old recorder held the microphone", 1, oldReleasesAtOpen.get())
        } finally {
            mayRelease.countDown()
        }
        new.invokeAsync("stopRecording")
    }

    @Test fun aNewScreenIsToldWhenTheOldOneNeverLetsGo() {
        val mayRelease = CountDownLatch(1)
        val closing = Recorder(mayRelease = mayRelease)
        val old = audio { closing }
        val opened = AtomicInteger()
        val new = audio { opened.incrementAndGet(); Recorder() }
        val root = rootIn(activity).apply { registerModule(old) }
        try {
            old.invokeAsync("startRecording")
            root.destroy()
            val start = Start(new)
            assertTrue(start.ends())
            assertNotNull("the new screen was not told", start.error)
            val error = start.error as BakeNativeModuleError
            assertEquals("E_FAILED", error.code)
            assertEquals("Audio.startRecording: another screen has not let go of the microphone yet", error.message)
            assertEquals(0, opened.get())
        } finally {
            mayRelease.countDown()
        }
        assertTrue(freed(closing))
        // Once it has let go, the same screen can record.
        assertTrue(settles { runCatching { new.invokeAsync("startRecording") }.isSuccess })
        new.invokeAsync("stopRecording")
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
        root.call("Audio", "startRecording")
        assertTrue(opening.await(5, TimeUnit.SECONDS))

        root.destroy()
        closed.countDown()

        assertTrue("the microphone is still open", freed(recorder))
    }

    /** Any call of the old document that settles late, here one that fails to load a sound. */
    @Test fun aCallFromBeforeAReloadLeavesTheNewRecordingAlone() {
        val loading = CountDownLatch(1)
        val mayFail = CountDownLatch(1)
        val opened = CountDownLatch(1)
        val recorder = Recorder()
        val module = audio(play = {
            loading.countDown()
            mayFail.await(5, TimeUnit.SECONDS)
            error("no such sound")
        }) {
            opened.countDown()
            recorder
        }
        val root = rootIn(activity).apply { registerModule(module) }
        root.call("Audio", "load", "https://example.com/a.mp3", null)
        assertTrue(loading.await(5, TimeUnit.SECONDS))

        root.reloadModules()
        root.call("Audio", "startRecording")
        assertTrue(opened.await(5, TimeUnit.SECONDS))
        mayFail.countDown()

        assertFalse("the old call stopped the new recording", settles(500) { recorder.releases.get() > 0 })
        root.destroy()
        assertTrue("the microphone is still open", freed(recorder))
    }

    /** The recorder that the old document asked for goes, and the new document's own one records. */
    @Test fun onlyTheRecorderFromBeforeAReloadIsFreed() {
        val opening = CountDownLatch(1)
        val mayOpen = CountDownLatch(1)
        val opened = CountDownLatch(2)
        val recorders = listOf(Recorder(), Recorder())
        val count = AtomicInteger()
        val module = audio {
            val index = count.getAndIncrement()
            if (index == 0) {
                opening.countDown()
                mayOpen.await(5, TimeUnit.SECONDS)
            }
            opened.countDown()
            recorders[index]
        }
        val root = rootIn(activity).apply { registerModule(module) }
        root.call("Audio", "startRecording")
        assertTrue(opening.await(5, TimeUnit.SECONDS))

        root.reloadModules()
        root.call("Audio", "startRecording")
        mayOpen.countDown()

        assertTrue(opened.await(5, TimeUnit.SECONDS))
        assertTrue("the old recorder is still open", freed(recorders[0]))
        assertFalse("the new recording stopped", settles(500) { recorders[1].releases.get() > 0 })
        root.destroy()
        assertTrue("the microphone is still open", freed(recorders[1]))
    }

    /** The recorder was still opening when the screen closed: it must not start for nobody. */
    @Test fun aRecorderThatOpensAfterTheEndIsFreed() {
        val opening = CountDownLatch(1)
        val mayOpen = CountDownLatch(1)
        val recorder = Recorder()
        var file: File? = null
        val module = audio { output ->
            opening.countDown()
            mayOpen.await(10, TimeUnit.SECONDS)
            file = output.apply { writeText("half a recording") }
            recorder
        }
        val root = rootIn(activity).apply { registerModule(module) }
        val start = Start(module)
        try {
            assertTrue(opening.await(5, TimeUnit.SECONDS))
            root.destroy()
        } finally {
            mayOpen.countDown()
        }

        assertTrue(start.ends())
        assertEquals(
            "Audio.startRecording: the screen closed before recording started",
            (start.error as BakeNativeModuleError).message,
        )
        assertEquals(1, recorder.releases.get())
        assertFalse(file!!.exists())
    }
}
