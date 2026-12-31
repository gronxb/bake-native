package com.bakenative

import android.os.Looper
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.InstalledModules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** A root that ends tells each of its modules, whatever the app's JavaScript did (#715). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ModuleReleaseTest {
    private class Device(name: String, val log: MutableList<String>, val fail: Boolean = false) : BakeNativeSpecModule(name) {
        /** The call has started, and may go on. */
        val started = CountDownLatch(1)
        val proceed = CountDownLatch(1)
        @Volatile var open = false
        var thread: Thread? = null

        override fun members(): List<BakeNativeMember> = listOf(
            BakeNativeGenerated.asyncFunction("open", emptyList(), "void") {
                started.countDown()
                proceed.await(5, TimeUnit.SECONDS)
                open = true
                Unit
            },
            BakeNativeGenerated.function("peek", emptyList(), "boolean") { open },
        )

        override fun releaseResources() {
            thread = Thread.currentThread()
            open = false
            log += name
            if (fail) throw IllegalStateException("$name does not let go")
        }
    }

    private fun testRoot(): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        return try {
            BakeNativeRootView(RuntimeEnvironment.getApplication())
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
    }

    @Test fun concurrentRegistrationReleasesEveryDistinctModuleOnceOnMain() {
        val log = mutableListOf<String>()
        val installed = InstalledModules({ it() }, { _, failure -> throw failure })
        val shared = Device("Shared", log)
        val groups = List(8) { group -> List(32) { Device("Device${group}_$it", log) } }
        val start = CountDownLatch(1)
        val ready = CountDownLatch(groups.size)
        val workers = Executors.newFixedThreadPool(groups.size)
        try {
            val registrations = groups.map { group ->
                workers.submit {
                    ready.countDown()
                    start.await()
                    installed.add(shared)
                    group.forEach { installed.add(it) }
                }
            }
            assertTrue(ready.await(10, TimeUnit.SECONDS))
            start.countDown()
            registrations.forEach { it.get(10, TimeUnit.SECONDS) }
        } finally {
            workers.shutdownNow()
        }

        installed.releaseAll()
        val expected = groups.flatten() + shared
        assertEquals(expected.map { it.name }.sorted(), log.sorted())
        expected.forEach { assertSame(Looper.getMainLooper().thread, it.thread) }
    }

    @Test fun aModuleThatFailsDoesNotStopTheNextOne() {
        val log = mutableListOf<String>()
        val first = Device("First", log, fail = true)
        val second = Device("Second", log)
        val root = testRoot().apply { registerModule(first); registerModule(second) }

        root.destroy()

        assertEquals(listOf("First", "Second"), log)
        assertSame(Looper.getMainLooper().thread, second.thread)
        // Closing again is safe: nothing escapes, and each module is asked again.
        root.destroy()
        assertEquals(listOf("First", "Second", "First", "Second"), log)
    }

    @Test fun aRootTellsOnlyItsOwnModules() {
        val log = mutableListOf<String>()
        val root = testRoot().apply { registerModule(Device("Closing", log)) }
        val other = testRoot().apply { registerModule(Device("Staying", log)) }

        root.destroy()

        assertEquals(listOf("Closing"), log)
        other.destroy()
    }

    @Test fun aCallThatOpensSomethingAfterTheEndIsReleased() {
        val device = Device("Recorder", mutableListOf())
        val root = testRoot().apply { registerModule(device) }
        assertEquals(2, root.host.invokeModuleWithReqId(1, "Recorder", "open")[0])
        assertTrue(device.started.await(5, TimeUnit.SECONDS))

        root.destroy()
        root.destroy()
        device.proceed.countDown()

        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while ((device.log.size < 3 || device.open) && System.nanoTime() < deadline) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        assertEquals("the module holds something for a closed root", false, device.open)
        assertEquals(3, device.log.size)
    }

    @Test fun aCallThatSettlesBeforeTheEndIsNotReleasedTwice() {
        val log = mutableListOf<String>()
        val module = Device("Recorder", log)
        val installed = InstalledModules(onMain = { it() }, onFailure = { _, error -> throw error })
        installed.add(module)
        installed.add(module)

        installed.promise(module, resolve = {}, reject = {}).resolve(null)
        assertEquals(emptyList<String>(), log)
        installed.releaseAll()
        assertEquals(listOf("Recorder"), log)

        // A reload uses the module again: a call of the new document is not a late one.
        installed.promise(module, resolve = {}, reject = {}).resolve(null)
        assertEquals(listOf("Recorder"), log)
    }

    @Test fun aLateCallThatFailsIsReleasedToo() {
        val log = mutableListOf<String>()
        val module = Device("Recorder", log)
        val installed = InstalledModules(onMain = { it() }, onFailure = { _, error -> throw error })
        installed.add(module)
        val late = installed.promise(module, resolve = {}, reject = {})

        installed.releaseAll()
        late.reject(IllegalStateException("too late"))

        assertEquals(listOf("Recorder", "Recorder"), log)
    }

    /** What the module holds now is the new root's, or the reloaded document's. */
    @Test fun aLateCallTakesNothingFromANewerDocument() {
        for (sameRoot in listOf(false, true)) for (async in listOf(false, true)) {
            val log = mutableListOf<String>()
            val module = Device("Recorder", log)
            val old = InstalledModules(onMain = { it() }, onFailure = { _, error -> throw error })
            val new = if (sameRoot) old else InstalledModules(onMain = { it() }, onFailure = { _, error -> throw error })
            old.add(module)
            new.add(module)
            val late = old.promise(module, resolve = {}, reject = {})
            old.releaseAll()
            assertEquals(listOf("Recorder"), log)

            if (async) new.promise(module, resolve = {}, reject = {}).resolve(null) else new.use(module)
            late.resolve(null)

            assertEquals("sameRoot=$sameRoot async=$async", listOf("Recorder"), log)
            new.releaseAll()
            assertEquals("the new document still lets go", listOf("Recorder", "Recorder"), log)
        }
    }

    /** The same through two real roots: the second one's synchronous call counts as use. */
    @Test fun aLateCallOfAClosedRootLeavesTheNewRootsModuleAlone() {
        val device = Device("Recorder", mutableListOf())
        val old = testRoot().apply { registerModule(device) }
        old.host.invokeModuleWithReqId(1, "Recorder", "open")
        assertTrue(device.started.await(5, TimeUnit.SECONDS))
        old.destroy()

        val new = testRoot().apply { registerModule(device) }
        new.host.invokeModuleWithReqId(1, "Recorder", "peek")
        device.proceed.countDown()

        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!device.open && System.nanoTime() < deadline) Thread.sleep(5)
        repeat(40) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
        assertEquals(1, device.log.size)
        assertTrue(device.open)
        new.destroy()
        assertEquals(false, device.open)
    }

    /** JavaScript that closed its own root goes on to its end, and can open something again (#890). */
    @Test fun whatWasCalledAfterTheEndIsReleasedOnceMore() {
        val log = mutableListOf<String>()
        val used = Device("Used", log)
        val quiet = Device("Quiet", log)
        val installed = InstalledModules({ it() }, { _, error -> throw error })
        installed.add(used)
        installed.add(quiet)
        installed.use(quiet)
        installed.releaseAll()
        installed.use(used)
        log.clear()

        installed.releaseUsedSinceTheEnd()
        installed.releaseUsedSinceTheEnd()

        assertEquals(listOf("Used"), log)
    }
}
